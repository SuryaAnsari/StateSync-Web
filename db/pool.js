const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config();

const dbConfig = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'statesync_db',
  waitForConnections: true,
  connectionLimit: 10,
  namedPlaceholders: true,
  allowPublicKeyRetrieval: true,
};

let pool = null;

/**
 * Returns a shared MySQL connection pool configured from environment variables.
 * @returns {import('mysql2/promise').Pool}
 */
function getPool() {
  if (!pool) {
    pool = mysql.createPool(dbConfig);
  }
  return pool;
}

/**
 * Executes db/schema.sql so the database and all StateSync tables exist.
 * Connects without a default database first to allow CREATE DATABASE.
 */
async function ensureSchema() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const rawSql = fs.readFileSync(schemaPath, 'utf8');
  const statements = rawSql
    .split(/;\s*\r?\n/)
    .map((stmt) => stmt.trim())
    .filter(Boolean);

  const adminConn = await mysql.createConnection({
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    allowPublicKeyRetrieval: dbConfig.allowPublicKeyRetrieval,
    multipleStatements: false,
  });

  try {
    for (const stmt of statements) {
      await adminConn.query(stmt);
    }
  } finally {
    await adminConn.end();
  }
}

/**
 * Gracefully closes the active MySQL pool if initialized.
 */
async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

module.exports = {
  dbConfig,
  getPool,
  ensureSchema,
  closePool,
};
