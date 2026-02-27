// src/queries/accountQueries.js
const pool = require('../db');
const { getEventsForAggregate, getStateAtTimestamp } = require('../eventStore');

async function getAccountSummary(accountId) {
  const result = await pool.query(
    'SELECT * FROM account_summaries WHERE account_id = $1',
    [accountId]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    accountId: row.account_id,
    ownerName: row.owner_name,
    balance: parseFloat(row.balance),
    currency: row.currency,
    status: row.status,
  };
}

async function getAccountEvents(accountId) {
  const events = await getEventsForAggregate(accountId);
  if (events.length === 0) return null;
  return events.map(e => ({
    eventId: e.event_id,
    eventType: e.event_type,
    eventNumber: e.event_number,
    data: e.event_data,
    timestamp: e.timestamp,
  }));
}

async function getBalanceAtTimestamp(accountId, timestamp) {
  const state = await getStateAtTimestamp(accountId, timestamp);
  if (!state) return null;
  return {
    accountId,
    balanceAt: parseFloat(state.balance),
    timestamp,
  };
}

async function getTransactionHistory(accountId, page = 1, pageSize = 10) {
  const offset = (page - 1) * pageSize;

  const countResult = await pool.query(
    'SELECT COUNT(*) as total FROM transaction_history WHERE account_id = $1',
    [accountId]
  );
  const totalCount = parseInt(countResult.rows[0].total);
  const totalPages = Math.ceil(totalCount / pageSize);

  const result = await pool.query(
    `SELECT * FROM transaction_history WHERE account_id = $1
     ORDER BY timestamp DESC LIMIT $2 OFFSET $3`,
    [accountId, pageSize, offset]
  );

  return {
    currentPage: page,
    pageSize,
    totalPages,
    totalCount,
    items: result.rows.map(r => ({
      transactionId: r.transaction_id,
      type: r.type,
      amount: parseFloat(r.amount),
      description: r.description,
      timestamp: r.timestamp,
    })),
  };
}

module.exports = { getAccountSummary, getAccountEvents, getBalanceAtTimestamp, getTransactionHistory };
