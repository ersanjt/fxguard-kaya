const { DataTypes } = require('sequelize');

module.exports = (sequelize) => sequelize.define('FxReceiptDraft', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    tenantId: { type: DataTypes.UUID, allowNull: true },
    panelKey: { type: DataTypes.STRING(80), allowNull: false },
    messageId: { type: DataTypes.UUID, allowNull: false },
    fields: { type: DataTypes.JSON, allowNull: false, defaultValue: {} },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'pending' },
    extractionStatus: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'manual' },
    approvedBy: { type: DataTypes.UUID, allowNull: true },
    entryId: { type: DataTypes.UUID, allowNull: true },
}, {
    tableName: 'FxReceiptDrafts', timestamps: true,
    indexes: [{ unique: true, fields: ['panelKey', 'messageId'] }, { fields: ['tenantId'] }],
});
