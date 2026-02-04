const axios = require('axios');
const FormData = require('form-data');

const GROW_API_BASE_URL = process.env.GROW_API_BASE_URL || 'https://sandbox.meshulam.co.il/api/light/server/1.0';
const PAGE_CODE = process.env.GROW_PAGE_CODE;
const USER_ID = process.env.GROW_USER_ID;

/**
 * Create a payment process with Grow (Meshulam)
 * @param {Object} params Payment parameters
 * @returns {Promise<Object>} Grow API response
 */
async function createPaymentProcess(params) {
  const {
    sum,
    description,
    successUrl,
    cancelUrl,
    notifyUrl,
    fullName,
    phone,
    email,
    cField1,
    cField2,
    cField3,
    chargeType = 1,
    paymentNum = 1,
    maxPaymentNum,
    productData
  } = params;

  const formData = new FormData();

  // Required fields
  formData.append('pageCode', PAGE_CODE);
  formData.append('userId', USER_ID);
  formData.append('sum', sum.toString());
  formData.append('successUrl', successUrl);
  formData.append('cancelUrl', cancelUrl);
  formData.append('description', description);

  // Customer fields
  formData.append('pageField[fullName]', fullName);
  if (phone) formData.append('pageField[phone]', phone);
  if (email) formData.append('pageField[email]', email);

  // Optional fields
  formData.append('chargeType', chargeType.toString());
  formData.append('paymentNum', paymentNum.toString());
  if (maxPaymentNum) formData.append('maxPaymentNum', maxPaymentNum.toString());

  // Webhook URL for server-to-server notifications
  if (notifyUrl) formData.append('notifyUrl', notifyUrl);

  // Custom fields for tracking
  if (cField1) formData.append('cField1', cField1);
  if (cField2) formData.append('cField2', cField2);
  if (cField3) formData.append('cField3', cField3);

  // Product data if provided
  if (productData && Array.isArray(productData)) {
    productData.forEach((product, index) => {
      if (product.catalogNumber) formData.append(`productData[${index}][catalogNumber]`, product.catalogNumber);
      if (product.quantity) formData.append(`productData[${index}][quantity]`, product.quantity);
      if (product.price) formData.append(`productData[${index}][price]`, product.price);
      if (product.itemDescription) formData.append(`productData[${index}][itemDescription]`, product.itemDescription);
    });
  }

  try {
    const response = await axios.post(
      `${GROW_API_BASE_URL}/createPaymentProcess`,
      formData,
      {
        headers: {
          ...formData.getHeaders()
        }
      }
    );

    return response.data;
  } catch (error) {
    console.error('Grow createPaymentProcess error:', error.response?.data || error.message);
    throw error;
  }
}

/**
 * Approve a transaction with Grow (Meshulam)
 * CRITICAL: This must be called after receiving a success callback to finalize the payment
 * @param {Object} params Transaction parameters from callback
 * @returns {Promise<Object>} Grow API response
 */
async function approveTransaction(params) {
  const {
    transactionId,
    transactionToken,
    transactionTypeId,
    paymentType,
    sum,
    firstPaymentSum,
    periodicalPaymentSum,
    paymentsNum,
    allPaymentsNum,
    paymentDate,
    asmachta,
    description,
    fullName,
    payerPhone,
    payerEmail,
    cardSuffix,
    cardType,
    cardTypeCode,
    cardBrand,
    cardBrandCode,
    cardExp,
    processId,
    processToken
  } = params;

  const formData = new FormData();

  // Required fields
  formData.append('pageCode', PAGE_CODE);
  formData.append('transactionId', transactionId.toString());
  formData.append('transactionToken', transactionToken);
  formData.append('transactionTypeId', (transactionTypeId || 1).toString());
  formData.append('paymentType', (paymentType || 2).toString());
  formData.append('sum', sum.toString());
  formData.append('firstPaymentSum', (firstPaymentSum || sum).toString());
  formData.append('periodicalPaymentSum', (periodicalPaymentSum || 0).toString());
  formData.append('paymentsNum', (paymentsNum || 1).toString());
  formData.append('allPaymentsNum', (allPaymentsNum || 1).toString());
  formData.append('paymentDate', paymentDate || new Date().toISOString().split('T')[0]);
  formData.append('asmachta', (asmachta || 0).toString());
  formData.append('description', description || '');
  formData.append('fullName', fullName || '');
  formData.append('payerPhone', (payerPhone || '').toString());
  formData.append('payerEmail', payerEmail || '');
  formData.append('cardSuffix', (cardSuffix || '').toString());
  formData.append('cardType', cardType || '');
  formData.append('cardTypeCode', (cardTypeCode || 1).toString());
  formData.append('cardBrand', cardBrand || '');
  formData.append('cardBrandCode', (cardBrandCode || 3).toString());
  formData.append('cardExp', (cardExp || '').toString());
  formData.append('processId', processId.toString());
  formData.append('processToken', processToken);

  try {
    const response = await axios.post(
      `${GROW_API_BASE_URL}/approveTransaction`,
      formData,
      {
        headers: {
          ...formData.getHeaders()
        }
      }
    );

    return response.data;
  } catch (error) {
    console.error('Grow approveTransaction error:', error.response?.data || error.message);
    throw error;
  }
}

/**
 * Get transaction info from Grow
 * @param {string} transactionId Transaction ID
 * @param {string} transactionToken Transaction Token
 * @returns {Promise<Object>} Transaction info
 */
async function getTransactionInfo(transactionId, transactionToken) {
  const formData = new FormData();
  formData.append('pageCode', PAGE_CODE);
  formData.append('transactionId', transactionId.toString());
  formData.append('transactionToken', transactionToken);

  try {
    const response = await axios.post(
      `${GROW_API_BASE_URL}/getTransactionInfo`,
      formData,
      {
        headers: {
          ...formData.getHeaders()
        }
      }
    );

    return response.data;
  } catch (error) {
    console.error('Grow getTransactionInfo error:', error.response?.data || error.message);
    throw error;
  }
}

module.exports = {
  createPaymentProcess,
  approveTransaction,
  getTransactionInfo
};
