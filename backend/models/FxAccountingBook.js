const { DataTypes } = require('sequelize');

module.exports = (sequelize) => sequelize.define('FxAccountingBook', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    tenantId: { type: DataTypes.UUID, allowNull: true },
    panelKey: { type: DataTypes.STRING(80), allowNull: false, unique: true },
    baseCurrency: { type: DataTypes.STRING(10), allowNull: false },
    revision: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
}, { tableName: 'FxAccountingBooks', timestamps: true });
