// src/eventStore.js
const pool = require('./db');
const { v4: uuidv4 } = require('uuid');

const SNAPSHOT_THRESHOLD = 50;

/**
 * Load events for an aggregate, using snapshot if available.
 */
async function loadAggregate(aggregateId) {
  const client = await pool.connect();
  try {
    // Check for snapshot
    const snapshotResult = await client.query(
      'SELECT * FROM snapshots WHERE aggregate_id = $1',
      [aggregateId]
    );

    let state = null;
    let fromEventNumber = 0;

    if (snapshotResult.rows.length > 0) {
      const snapshot = snapshotResult.rows[0];
      state = snapshot.snapshot_data;
      fromEventNumber = snapshot.last_event_number;
    }

    // Load events after snapshot
    const eventsResult = await client.query(
      'SELECT * FROM events WHERE aggregate_id = $1 AND event_number > $2 ORDER BY event_number ASC',
      [aggregateId, fromEventNumber]
    );

    return { state, events: eventsResult.rows };
  } finally {
    client.release();
  }
}

/**
 * Apply events to reconstruct aggregate state.
 */
function applyEvents(initialState, events) {
  let state = initialState;
  for (const event of events) {
    state = applyEvent(state, event);
  }
  return state;
}

function applyEvent(state, event) {
  const data = event.event_data || event;
  switch (event.event_type) {
    case 'AccountCreated':
      return {
        accountId: data.accountId,
        ownerName: data.ownerName,
        balance: parseFloat(data.initialBalance || 0),
        currency: data.currency,
        status: 'OPEN',
        eventNumber: event.event_number,
        processedTransactionIds: new Set(),
      };
    case 'MoneyDeposited':
      return {
        ...state,
        balance: parseFloat(state.balance) + parseFloat(data.amount),
        eventNumber: event.event_number,
        processedTransactionIds: state.processedTransactionIds instanceof Set
          ? new Set([...state.processedTransactionIds, data.transactionId])
          : new Set(state.processedTransactionIds ? [...state.processedTransactionIds, data.transactionId] : [data.transactionId]),
      };
    case 'MoneyWithdrawn':
      return {
        ...state,
        balance: parseFloat(state.balance) - parseFloat(data.amount),
        eventNumber: event.event_number,
        processedTransactionIds: state.processedTransactionIds instanceof Set
          ? new Set([...state.processedTransactionIds, data.transactionId])
          : new Set(state.processedTransactionIds ? [...state.processedTransactionIds, data.transactionId] : [data.transactionId]),
      };
    case 'AccountClosed':
      return {
        ...state,
        status: 'CLOSED',
        eventNumber: event.event_number,
      };
    default:
      return state;
  }
}

/**
 * Get current aggregate state.
 */
async function getAggregateState(aggregateId) {
  const { state: snapshotState, events } = await loadAggregate(aggregateId);
  if (!snapshotState && events.length === 0) return null;

  // Restore processedTransactionIds as a Set from snapshot
  let initialState = snapshotState;
  if (initialState && initialState.processedTransactionIds) {
    initialState = {
      ...initialState,
      processedTransactionIds: new Set(initialState.processedTransactionIds),
    };
  }

  return applyEvents(initialState, events);
}

/**
 * Append new events to the event store.
 */
async function appendEvents(aggregateId, aggregateType, newEvents, client) {
  const shouldRelease = !client;
  if (!client) client = await pool.connect();

  try {
    // Get current max event number for this aggregate
    const maxResult = await client.query(
      'SELECT COALESCE(MAX(event_number), 0) as max_num FROM events WHERE aggregate_id = $1',
      [aggregateId]
    );
    let eventNumber = parseInt(maxResult.rows[0].max_num);

    const savedEvents = [];
    for (const event of newEvents) {
      eventNumber++;
      const eventId = uuidv4();
      await client.query(
        `INSERT INTO events (event_id, aggregate_id, aggregate_type, event_type, event_data, event_number, timestamp, version, global_sequence)
         VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, nextval('global_event_seq'))`,
        [eventId, aggregateId, aggregateType, event.eventType, JSON.stringify(event.data), eventNumber, event.version || 1]
      );
      savedEvents.push({ eventId, eventNumber, ...event });
    }

    // Check if snapshot needed
    const totalEvents = eventNumber;
    if (totalEvents % SNAPSHOT_THRESHOLD === 0 || (totalEvents > SNAPSHOT_THRESHOLD && Math.floor((totalEvents - newEvents.length) / SNAPSHOT_THRESHOLD) < Math.floor(totalEvents / SNAPSHOT_THRESHOLD))) {
      await createSnapshot(aggregateId, client);
    }

    return savedEvents;
  } finally {
    if (shouldRelease) client.release();
  }
}

/**
 * Create a snapshot of aggregate state.
 */
async function createSnapshot(aggregateId, client) {
  const shouldRelease = !client;
  if (!client) client = await pool.connect();

  try {
    const eventsResult = await client.query(
      'SELECT * FROM events WHERE aggregate_id = $1 ORDER BY event_number ASC',
      [aggregateId]
    );

    if (eventsResult.rows.length === 0) return;

    const state = applyEvents(null, eventsResult.rows);
    const lastEventNumber = eventsResult.rows[eventsResult.rows.length - 1].event_number;

    // Convert Set to Array for JSON storage
    const snapshotState = {
      ...state,
      processedTransactionIds: state.processedTransactionIds instanceof Set
        ? [...state.processedTransactionIds]
        : (state.processedTransactionIds || []),
    };

    await client.query(
      `INSERT INTO snapshots (snapshot_id, aggregate_id, snapshot_data, last_event_number, created_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (aggregate_id) DO UPDATE
       SET snapshot_data = $3, last_event_number = $4, created_at = NOW()`,
      [uuidv4(), aggregateId, JSON.stringify(snapshotState), lastEventNumber]
    );
  } finally {
    if (shouldRelease) client.release();
  }
}

/**
 * Get all events for an aggregate (for audit/time-travel).
 */
async function getEventsForAggregate(aggregateId) {
  const result = await pool.query(
    'SELECT * FROM events WHERE aggregate_id = $1 ORDER BY event_number ASC',
    [aggregateId]
  );
  return result.rows;
}

/**
 * Get state at a specific timestamp by replaying events up to that point.
 */
async function getStateAtTimestamp(aggregateId, timestamp) {
  const result = await pool.query(
    'SELECT * FROM events WHERE aggregate_id = $1 AND timestamp <= $2 ORDER BY event_number ASC',
    [aggregateId, timestamp]
  );
  if (result.rows.length === 0) return null;
  return applyEvents(null, result.rows);
}

module.exports = {
  getAggregateState,
  appendEvents,
  getEventsForAggregate,
  getStateAtTimestamp,
  applyEvents,
  applyEvent,
};
