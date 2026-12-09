require('dotenv').config();
if ((process.env.ADMIN_PASSWORD || '').length < 16) {
    throw new Error('Set a unique ADMIN_PASSWORD of at least 16 characters before seeding.');
}
const models = require('./models');
const { User, sequelize } = models;
const { MAIN_ADMIN_EMAILS } = require('./lib/permissions');
const { ensureDefaultDepartments } = require('./services/defaultDepartments');

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

const ADMIN_CONFIGS = [
    { email: 'admin@kaya.fxguard.io', name: 'Admin', username: 'Admin' },
    { email: 'ersanjahedtabrizi@gmail.com', name: 'Ersan', username: 'Ersan' },
];

async function seed() {
    try {
        await models.sequelize.authenticate();
        await ensureDefaultDepartments();
        for (const cfg of ADMIN_CONFIGS) {
            if (!MAIN_ADMIN_EMAILS.includes(cfg.email)) continue;
            const existing = await User.findOne({
                where: sequelize.where(sequelize.fn('LOWER', sequelize.col('email')), cfg.email)
            });
            if (!existing) {
                await User.create({
                    name: cfg.name,
                    username: cfg.username,
                    email: cfg.email,
                    password: ADMIN_PASSWORD,
                    role: 'owner',
                    branchId: null,
                    departmentId: null,
                    isActive: true
                });
                console.log('✅ کاربر ادمین اصلی ایجاد شد: ' + cfg.email);
            } else {
                console.log('Existing administrator preserved: ' + existing.email);
            }
        }
        process.exit(0);
    } catch (err) {
        console.error('خطا در seed:', err);
        process.exit(1);
    }
}

seed();
