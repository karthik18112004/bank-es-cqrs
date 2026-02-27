// src/index.js
require('dotenv').config();
const express = require('express');
const pool = require('./db');
const routes = require('./routes');

const app = express();
const PORT = process.env.API_PORT || 8080;

app.use(express.json());

// Mount all routes under /api, but expose /health at root level too
app.use('/api', routes);
app.get('/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

// Global error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

async function waitForDb(retries = 10, delay = 3000) {
  for (let i = 0; i < retries; i++) {
    try {
      await pool.query('SELECT 1');
      console.log('✅ Database connected');
      return;
    } catch (err) {
      console.log(`⏳ Waiting for database... (${i + 1}/${retries})`);
      await new Promise(r => setTimeout(r, delay));
    }
  }
  throw new Error('Could not connect to database');
}

async function start() {
  await waitForDb();
  app.listen(PORT, () => {
    console.log(`🚀 Bank ES/CQRS API running on port ${PORT}`);
  });
}

start().catch(err => {
  console.error('Failed to start:', err);
  process.exit(1);
});
