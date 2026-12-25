const { Sequelize } = require('sequelize');
const fs = require('fs');
const env = require('./env');
const { assertSafeTestDatabase } = require('./env');

function buildDialectOptions() {
  const options = {};

  if (env.db.dialect === 'mysql') {
    options.connectTimeout = 10000;
    options.enableKeepAlive = true;
    options.keepAliveInitialDelay = 10000;
  }

  if (!env.db.ssl) return options;

  const ssl = {
    minVersion: 'TLSv1.2',
    rejectUnauthorized: env.db.sslRejectUnauthorized,
  };

  if (env.db.sslCaPath) {
    ssl.ca = fs.readFileSync(env.db.sslCaPath);
  }

  options.ssl = ssl;
  return options;
}

// Fail-closed guard: ensure tests NEVER connect to an unsafe or working/production database
assertSafeTestDatabase(env);

const sequelize = new Sequelize(env.db.name, env.db.user, env.db.password, {
  host: env.db.host,
  port: env.db.port,
  dialect: env.db.dialect,
  storage: env.db.storage || undefined,
  dialectOptions: buildDialectOptions(),
  ...(env.db.dialect !== 'sqlite'
    ? {
        pool: {
          max: Number(process.env.DB_POOL_MAX || 5),
          min: 0,
          acquire: 20000,
          idle: 10000,
          evict: 5000,
        },
      }
    : {}),
  logging: env.db.logging,
  define: {
    underscored: true,
    timestamps: true,
  },
});

module.exports = sequelize;
