// src/routes.js
const express = require('express');
const router = express.Router();
const { createAccount, depositMoney, withdrawMoney, closeAccount } = require('./commands/accountCommands');
const { getAccountSummary, getAccountEvents, getBalanceAtTimestamp, getTransactionHistory } = require('./queries/accountQueries');
const { rebuildProjections, getProjectionStatus } = require('./projections');

// Health check
router.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// =====================
// COMMAND ENDPOINTS
// =====================

// POST /api/accounts - Create account
router.post('/accounts', async (req, res) => {
  try {
    const { accountId, ownerName, initialBalance, currency } = req.body;
    if (!accountId || !ownerName) {
      return res.status(400).json({ error: 'accountId and ownerName are required' });
    }
    await createAccount({ accountId, ownerName, initialBalance, currency });
    res.status(202).json({ message: 'Account creation command accepted', accountId });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// POST /api/accounts/:accountId/deposit
router.post('/accounts/:accountId/deposit', async (req, res) => {
  try {
    const { amount, description, transactionId } = req.body;
    if (!amount || !transactionId) {
      return res.status(400).json({ error: 'amount and transactionId are required' });
    }
    if (amount <= 0) {
      return res.status(400).json({ error: 'amount must be positive' });
    }
    await depositMoney(req.params.accountId, { amount, description, transactionId });
    res.status(202).json({ message: 'Deposit command accepted' });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// POST /api/accounts/:accountId/withdraw
router.post('/accounts/:accountId/withdraw', async (req, res) => {
  try {
    const { amount, description, transactionId } = req.body;
    if (!amount || !transactionId) {
      return res.status(400).json({ error: 'amount and transactionId are required' });
    }
    if (amount <= 0) {
      return res.status(400).json({ error: 'amount must be positive' });
    }
    await withdrawMoney(req.params.accountId, { amount, description, transactionId });
    res.status(202).json({ message: 'Withdrawal command accepted' });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// POST /api/accounts/:accountId/close
router.post('/accounts/:accountId/close', async (req, res) => {
  try {
    const { reason } = req.body;
    await closeAccount(req.params.accountId, { reason });
    res.status(202).json({ message: 'Account close command accepted' });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// =====================
// QUERY ENDPOINTS
// =====================

// GET /api/accounts/:accountId - Current state from projection
router.get('/accounts/:accountId', async (req, res) => {
  try {
    const summary = await getAccountSummary(req.params.accountId);
    if (!summary) return res.status(404).json({ error: 'Account not found' });
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/accounts/:accountId/events - Full event stream (audit)
router.get('/accounts/:accountId/events', async (req, res) => {
  try {
    const events = await getAccountEvents(req.params.accountId);
    if (!events) return res.status(404).json({ error: 'Account not found' });
    res.json(events);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/accounts/:accountId/balance-at/:timestamp - Time-travel query
router.get('/accounts/:accountId/balance-at/:timestamp', async (req, res) => {
  try {
    const result = await getBalanceAtTimestamp(req.params.accountId, req.params.timestamp);
    if (!result) return res.status(404).json({ error: 'No data found at that timestamp' });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/accounts/:accountId/transactions - Paginated transaction history
router.get('/accounts/:accountId/transactions', async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 10;
    const history = await getTransactionHistory(req.params.accountId, page, pageSize);
    res.json(history);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================
// PROJECTION ADMIN
// =====================

// POST /api/projections/rebuild
router.post('/projections/rebuild', async (req, res) => {
  try {
    // Run asynchronously
    rebuildProjections().catch(console.error);
    res.status(202).json({ message: 'Projection rebuild initiated.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/projections/status
router.get('/projections/status', async (req, res) => {
  try {
    const status = await getProjectionStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
