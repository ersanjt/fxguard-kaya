const { DataTypes } = require('sequelize');

module.exports = (sequelize) => sequelize.define('FxAccountingEntry', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    tenantId: { type: DataTypes.UUID, allowNull: true },
    bookId: { type: DataTypes.UUID, allowNull: false },
    requestId: { type: DataTypes.STRING(100), allowNull: false },
    kind: { type: DataTypes.STRING(20), allowNull: false },
    description: { type: DataTypes.STRING(500), allowNull: false, defaultValue: '' },
    userId: { type: DataTypes.UUID, allowNull: false },
    receiptId: { type: DataTypes.UUID, allowNull: true },
    payload: { type: DataTypes.JSON, allowNull: false },
    lines: { type: DataTypes.JSON, allowNull: false },
    profit: { type: DataTypes.STRING(80), allowNull: false, defaultValue: '0' },
}, {
    tableName: 'FxAccountingEntries', timestamps: true,
    indexes: [{ unique: true, fields: ['bookId', 'requestId'] }, { fields: ['tenantId', 'bookId'] }],
});
