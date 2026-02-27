// src/projections.js
const pool = require('./db');

/**
 * Update account_summaries projection.
 */
async function projectEvent(event, client) {
  const shouldRelease = !client;
  if (!client) client = await pool.connect();

  try {
    const data = event.event_data;

    switch (event.event_type) {
      case 'AccountCreated':
        await client.query(
          `INSERT INTO account_summaries (account_id, owner_name, balance, currency, status, version)
           VALUES ($1, $2, $3, $4, 'OPEN', $5)
           ON CONFLICT (account_id) DO UPDATE
           SET owner_name = $2, balance = $3, currency = $4, status = 'OPEN', version = $5`,
          [data.accountId, data.ownerName, parseFloat(data.initialBalance || 0), data.currency, event.event_number]
        );
        break;

      case 'MoneyDeposited':
        await client.query(
          `UPDATE account_summaries
           SET balance = balance + $2, version = $3
           WHERE account_id = $1 AND version < $3`,
          [data.accountId, parseFloat(data.amount), event.event_number]
        );
        // Idempotent insert into transaction_history
        await client.query(
          `INSERT INTO transaction_history (transaction_id, account_id, type, amount, description, timestamp)
           VALUES ($1, $2, 'DEPOSIT', $3, $4, $5)
           ON CONFLICT (transaction_id) DO NOTHING`,
          [data.transactionId, data.accountId, parseFloat(data.amount), data.description || '', event.timestamp]
        );
        break;

      case 'MoneyWithdrawn':
        await client.query(
          `UPDATE account_summaries
           SET balance = balance - $2, version = $3
           WHERE account_id = $1 AND version < $3`,
          [data.accountId, parseFloat(data.amount), event.event_number]
        );
        await client.query(
          `INSERT INTO transaction_history (transaction_id, account_id, type, amount, description, timestamp)
           VALUES ($1, $2, 'WITHDRAWAL', $3, $4, $5)
           ON CONFLICT (transaction_id) DO NOTHING`,
          [data.transactionId, data.accountId, parseFloat(data.amount), data.description || '', event.timestamp]
        );
        break;

      case 'AccountClosed':
        await client.query(
          `UPDATE account_summaries
           SET status = 'CLOSED', version = $2
           WHERE account_id = $1 AND version < $2`,
          [data.accountId, event.event_number]
        );
        break;
    }

    // Update projection metadata
    if (event.global_sequence) {
      await client.query(
        `UPDATE projection_metadata
         SET last_processed_event_number_global = GREATEST(last_processed_event_number_global, $1), updated_at = NOW()
         WHERE last_processed_event_number_global < $1`,
        [event.global_sequence]
      );
    }
  } finally {
    if (shouldRelease) client.release();
  }
}

/**
 * Rebuild all projections from scratch.
 */
async function rebuildProjections() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Clear read models
    await client.query('DELETE FROM account_summaries');
    await client.query('DELETE FROM transaction_history');
    await client.query(`UPDATE projection_metadata SET last_processed_event_number_global = 0, updated_at = NOW()`);

    // Replay all events in order
    const result = await client.query(
      'SELECT * FROM events ORDER BY global_sequence ASC'
    );

    for (const event of result.rows) {
      await projectEvent(event, client);
    }

    // Update metadata
    if (result.rows.length > 0) {
      const maxGlobal = result.rows[result.rows.length - 1].global_sequence;
      await client.query(
        `UPDATE projection_metadata SET last_processed_event_number_global = $1, updated_at = NOW()`,
        [maxGlobal]
      );
    }

    await client.query('COMMIT');
    return { eventsReplayed: result.rows.length };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Get projection status.
 */
async function getProjectionStatus() {
  const totalResult = await pool.query('SELECT COUNT(*) as total, MAX(global_sequence) as max_seq FROM events');
  const metaResult = await pool.query('SELECT * FROM projection_metadata ORDER BY name');

  const totalEvents = parseInt(totalResult.rows[0].total);
  const maxSeq = parseInt(totalResult.rows[0].max_seq) || 0;

  const projections = metaResult.rows.map(p => ({
    name: p.name,
    lastProcessedEventNumberGlobal: parseInt(p.last_processed_event_number_global),
    lag: Math.max(0, maxSeq - parseInt(p.last_processed_event_number_global)),
  }));

  return { totalEventsInStore: totalEvents, projections };
}

module.exports = { projectEvent, rebuildProjections, getProjectionStatus };
