// src/commands/accountCommands.js
const pool = require('../db');
const { getAggregateState, appendEvents } = require('../eventStore');
const { projectEvent } = require('../projections');

async function createAccount({ accountId, ownerName, initialBalance = 0, currency = 'USD' }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Check if account already exists
    const existing = await client.query(
      'SELECT 1 FROM events WHERE aggregate_id = $1 LIMIT 1',
      [accountId]
    );
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      const err = new Error('Account already exists');
      err.statusCode = 409;
      throw err;
    }

    const event = {
      eventType: 'AccountCreated',
      data: { accountId, ownerName, initialBalance, currency },
      version: 1,
    };

    const saved = await appendEvents(accountId, 'BankAccount', [event], client);

    // Get the saved event with timestamp for projection
    const eventRow = await client.query(
      'SELECT * FROM events WHERE aggregate_id = $1 AND event_number = 1',
      [accountId]
    );
    await projectEvent(eventRow.rows[0], client);

    await client.query('COMMIT');
    return saved;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function depositMoney(accountId, { amount, description, transactionId }) {
  if (!amount || amount <= 0) {
    const err = new Error('Amount must be positive');
    err.statusCode = 400;
    throw err;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const state = await getAggregateState(accountId);
    if (!state) {
      await client.query('ROLLBACK');
      const err = new Error('Account not found');
      err.statusCode = 404;
      throw err;
    }
    if (state.status === 'CLOSED') {
      await client.query('ROLLBACK');
      const err = new Error('Account is closed');
      err.statusCode = 409;
      throw err;
    }

    // Idempotency check
    const txIds = state.processedTransactionIds instanceof Set
      ? state.processedTransactionIds
      : new Set(state.processedTransactionIds || []);
    if (txIds.has(transactionId)) {
      await client.query('ROLLBACK');
      const err = new Error('Duplicate transaction');
      err.statusCode = 409;
      throw err;
    }

    const event = {
      eventType: 'MoneyDeposited',
      data: { accountId, amount, description, transactionId },
      version: 1,
    };

    const saved = await appendEvents(accountId, 'BankAccount', [event], client);

    // Get saved event for projection
    const eventRow = await client.query(
      'SELECT * FROM events WHERE event_id = $1',
      [saved[0].eventId]
    );
    await projectEvent(eventRow.rows[0], client);

    await client.query('COMMIT');
    return saved;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function withdrawMoney(accountId, { amount, description, transactionId }) {
  if (!amount || amount <= 0) {
    const err = new Error('Amount must be positive');
    err.statusCode = 400;
    throw err;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const state = await getAggregateState(accountId);
    if (!state) {
      await client.query('ROLLBACK');
      const err = new Error('Account not found');
      err.statusCode = 404;
      throw err;
    }
    if (state.status === 'CLOSED') {
      await client.query('ROLLBACK');
      const err = new Error('Account is closed');
      err.statusCode = 409;
      throw err;
    }
    if (parseFloat(state.balance) < parseFloat(amount)) {
      await client.query('ROLLBACK');
      const err = new Error('Insufficient funds');
      err.statusCode = 409;
      throw err;
    }

    // Idempotency check
    const txIds = state.processedTransactionIds instanceof Set
      ? state.processedTransactionIds
      : new Set(state.processedTransactionIds || []);
    if (txIds.has(transactionId)) {
      await client.query('ROLLBACK');
      const err = new Error('Duplicate transaction');
      err.statusCode = 409;
      throw err;
    }

    const event = {
      eventType: 'MoneyWithdrawn',
      data: { accountId, amount, description, transactionId },
      version: 1,
    };

    const saved = await appendEvents(accountId, 'BankAccount', [event], client);

    const eventRow = await client.query(
      'SELECT * FROM events WHERE event_id = $1',
      [saved[0].eventId]
    );
    await projectEvent(eventRow.rows[0], client);

    await client.query('COMMIT');
    return saved;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function closeAccount(accountId, { reason }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const state = await getAggregateState(accountId);
    if (!state) {
      await client.query('ROLLBACK');
      const err = new Error('Account not found');
      err.statusCode = 404;
      throw err;
    }
    if (state.status === 'CLOSED') {
      await client.query('ROLLBACK');
      const err = new Error('Account is already closed');
      err.statusCode = 409;
      throw err;
    }
    if (parseFloat(state.balance) !== 0) {
      await client.query('ROLLBACK');
      const err = new Error('Account balance must be zero to close');
      err.statusCode = 409;
      throw err;
    }

    const event = {
      eventType: 'AccountClosed',
      data: { accountId, reason },
      version: 1,
    };

    const saved = await appendEvents(accountId, 'BankAccount', [event], client);

    const eventRow = await client.query(
      'SELECT * FROM events WHERE event_id = $1',
      [saved[0].eventId]
    );
    await projectEvent(eventRow.rows[0], client);

    await client.query('COMMIT');
    return saved;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { createAccount, depositMoney, withdrawMoney, closeAccount };
