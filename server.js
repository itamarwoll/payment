require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const path = require('path');
const growService = require('./services/growService');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// View engine setup
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// In-memory store for pending payments (use Redis/DB in production)
const pendingPayments = new Map();

/**
 * POST /payment-process
 * Called by GHL when the iframe loads. Receives payment_initiate_props.
 * Renders a frontend page that sends custom_provider_ready event to GHL.
 */
app.post('/payment-process', (req, res) => {
  console.log('=== GHL Payment Process Request ===');
  console.log('Body:', JSON.stringify(req.body, null, 2));

  // Extract payment initiation props from GHL
  const paymentProps = req.body;

  // Store payment props for later use (keyed by orderId or transactionId)
  const paymentId = paymentProps.orderId || paymentProps.transactionId || Date.now().toString();
  pendingPayments.set(paymentId, {
    ...paymentProps,
    createdAt: new Date()
  });

  // Render the payment iframe page
  res.render('payment', {
    paymentId,
    amount: paymentProps.amount || 0,
    currency: paymentProps.currency || 'ILS',
    contact: paymentProps.contact || {},
    productDetails: paymentProps.productDetails || [],
    orderId: paymentProps.orderId,
    transactionId: paymentProps.transactionId,
    locationId: paymentProps.locationId,
    mode: paymentProps.mode || 'payment'
  });
});

/**
 * POST /api/grow/create
 * Called when user clicks "Pay" in the iframe.
 * Initiates payment with Grow API and returns the payment URL.
 */
app.post('/api/grow/create', async (req, res) => {
  console.log('=== Create Grow Payment Request ===');
  console.log('Body:', JSON.stringify(req.body, null, 2));

  try {
    const { paymentId, amount, contact, description } = req.body;

    // Get stored payment props
    const paymentProps = pendingPayments.get(paymentId);
    if (!paymentProps) {
      return res.status(400).json({
        success: false,
        error: 'Payment session not found or expired'
      });
    }

    // Build success and cancel URLs
    const baseUrl = process.env.BASE_URL || `http://localhost:${PORT}`;
    const successUrl = `${baseUrl}/payment-success?paymentId=${paymentId}`;
    const cancelUrl = `${baseUrl}/payment-cancel?paymentId=${paymentId}`;
    const notifyUrl = `${baseUrl}/api/grow/callback`;

    // Prepare customer data
    const fullName = contact?.full_name ||
                     `${contact?.first_name || ''} ${contact?.last_name || ''}`.trim() ||
                     'Customer';
    const phone = contact?.phone || '';
    const email = contact?.email || '';

    // Call Grow API to create payment process
    const growResponse = await growService.createPaymentProcess({
      sum: amount,
      description: description || `Order ${paymentId}`,
      successUrl,
      cancelUrl,
      notifyUrl,
      fullName,
      phone,
      email,
      cField1: paymentId, // Store our paymentId for reference
      cField2: paymentProps.orderId || '',
      cField3: paymentProps.transactionId || ''
    });

    console.log('Grow API Response:', JSON.stringify(growResponse, null, 2));

    if (growResponse.status === 1 && growResponse.data?.url) {
      // Update stored payment with Grow process info
      pendingPayments.set(paymentId, {
        ...paymentProps,
        growProcessId: growResponse.data.processId,
        growProcessToken: growResponse.data.processToken,
        status: 'pending_payment'
      });

      return res.json({
        success: true,
        paymentUrl: growResponse.data.url,
        processId: growResponse.data.processId
      });
    } else {
      return res.status(400).json({
        success: false,
        error: growResponse.err?.message || 'Failed to create payment process'
      });
    }
  } catch (error) {
    console.error('Error creating Grow payment:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

/**
 * POST /api/grow/callback
 * Webhook listener for Grow payment notifications.
 * CRITICAL: When Grow sends success webhook, must call approveTransaction API.
 */
app.post('/api/grow/callback', async (req, res) => {
  console.log('=== Grow Callback Received ===');
  console.log('Body:', JSON.stringify(req.body, null, 2));

  try {
    const callbackData = req.body;

    // Extract key fields from callback
    const {
      transactionId,
      transactionToken,
      processId,
      processToken,
      status,
      statusCode,
      sum,
      fullName,
      payerPhone,
      payerEmail,
      cardSuffix,
      cardType,
      cardTypeCode,
      cardBrand,
      cardBrandCode,
      cardExp,
      transactionTypeId,
      paymentType,
      paymentsNum,
      allPaymentsNum,
      firstPaymentSum,
      periodicalPaymentSum,
      paymentDate,
      asmachta,
      description,
      cField1 // Our paymentId
    } = callbackData;

    const paymentId = cField1;

    // Check if payment was successful (status code 1 typically means success)
    if (statusCode === 1 || status === 'success' || status === '1') {
      console.log(`Payment ${paymentId} successful - Approving transaction...`);

      // CRITICAL: Call approveTransaction API to finalize the payment
      const approvalResponse = await growService.approveTransaction({
        transactionId,
        transactionToken,
        transactionTypeId: transactionTypeId || 1,
        paymentType: paymentType || 2,
        sum,
        firstPaymentSum: firstPaymentSum || sum,
        periodicalPaymentSum: periodicalPaymentSum || 0,
        paymentsNum: paymentsNum || 1,
        allPaymentsNum: allPaymentsNum || 1,
        paymentDate: paymentDate || new Date().toISOString().split('T')[0],
        asmachta: asmachta || 0,
        description: description || '',
        fullName,
        payerPhone,
        payerEmail,
        cardSuffix,
        cardType,
        cardTypeCode: cardTypeCode || 1,
        cardBrand,
        cardBrandCode: cardBrandCode || 3,
        cardExp,
        processId,
        processToken
      });

      console.log('Approval Response:', JSON.stringify(approvalResponse, null, 2));

      // Update payment status
      if (paymentId && pendingPayments.has(paymentId)) {
        const paymentProps = pendingPayments.get(paymentId);
        pendingPayments.set(paymentId, {
          ...paymentProps,
          status: 'approved',
          growTransactionId: transactionId,
          approvalResponse
        });
      }

      // Store the successful transaction for the success page to retrieve
      if (paymentId) {
        pendingPayments.set(`approved_${paymentId}`, {
          transactionId,
          paymentId,
          amount: sum,
          status: 'approved'
        });
      }
    } else {
      console.log(`Payment ${paymentId} failed or pending with status: ${status}`);

      if (paymentId && pendingPayments.has(paymentId)) {
        const paymentProps = pendingPayments.get(paymentId);
        pendingPayments.set(paymentId, {
          ...paymentProps,
          status: 'failed',
          failureReason: status
        });
      }
    }

    // Respond to Grow that we received the callback
    res.status(200).json({ received: true });
  } catch (error) {
    console.error('Error processing Grow callback:', error);
    // Still return 200 to acknowledge receipt
    res.status(200).json({ received: true, error: error.message });
  }
});

/**
 * GET /payment-success
 * After approval, render page that notifies GHL frontend via postMessage.
 */
app.get('/payment-success', (req, res) => {
  console.log('=== Payment Success Page ===');
  const { paymentId } = req.query;

  // Get the approved transaction data
  const approvedData = pendingPayments.get(`approved_${paymentId}`);
  const paymentProps = pendingPayments.get(paymentId);

  res.render('success', {
    paymentId,
    transactionId: approvedData?.transactionId || paymentId,
    chargeId: approvedData?.transactionId || paymentId,
    amount: approvedData?.amount || paymentProps?.amount,
    status: approvedData?.status || 'completed'
  });
});

/**
 * POST /payment-success
 * Alternative endpoint for POST-based success handling
 */
app.post('/payment-success', (req, res) => {
  console.log('=== Payment Success POST ===');
  console.log('Body:', JSON.stringify(req.body, null, 2));

  const paymentId = req.body.paymentId || req.query.paymentId;
  const approvedData = pendingPayments.get(`approved_${paymentId}`);
  const paymentProps = pendingPayments.get(paymentId);

  res.render('success', {
    paymentId,
    transactionId: approvedData?.transactionId || paymentId,
    chargeId: approvedData?.transactionId || paymentId,
    amount: approvedData?.amount || paymentProps?.amount,
    status: approvedData?.status || 'completed'
  });
});

/**
 * GET /payment-cancel
 * Handle payment cancellation
 */
app.get('/payment-cancel', (req, res) => {
  console.log('=== Payment Cancelled ===');
  const { paymentId } = req.query;

  res.render('cancel', {
    paymentId
  });
});

/**
 * Health check endpoint
 */
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Start server
app.listen(PORT, () => {
  console.log(`GHL-Grow Payment Middleware running on port ${PORT}`);
  console.log(`Base URL: ${process.env.BASE_URL || `http://localhost:${PORT}`}`);
});

module.exports = app;
