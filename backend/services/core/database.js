const models = require('../../models');
const { sequelize, RateCurrency } = models;
const { runPreSync, runPostSync } = require('./autoMigrate');

async function connectDatabases(logger, { readOnly = false } = {}) {
    try {
        if (readOnly && sequelize.getDialect() === 'sqlite' &&
            !require('fs').existsSync(sequelize.options.storage)) {
            throw new Error('Standby database snapshot is missing');
        }
        await sequelize.authenticate();
        if (readOnly) {
            logger.info('Standby database checked without migrations or seeds');
            return;
        }
        if (sequelize.getDialect() === 'sqlite') {
            await sequelize.query('PRAGMA journal_mode=WAL;');
            await sequelize.query('PRAGMA synchronous=NORMAL;');
        }

        await runPreSync(sequelize, logger);

        await sequelize.sync();
        logger.info(process.env.USE_SQLITE ? '✅ SQLite Connected (WAL)' : '✅ PostgreSQL Connected');

        await runPostSync(sequelize, logger, { RateCurrency });
    } catch (error) {
        logger.error('❌ Database Connection Error:', error);
        process.exit(1);
    }
}

module.exports = { connectDatabases };
