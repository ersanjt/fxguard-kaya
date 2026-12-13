'use strict';
const { DataTypes } = require('sequelize');

module.exports = sequelize => {
    const common = { tenantId: { type: DataTypes.UUID, allowNull: false }, panelKey: { type: DataTypes.STRING(64), allowNull: false } };
    const Policy = sequelize.define('StaffAttendancePolicy', {
        ...common, id: { type: DataTypes.STRING(64), primaryKey: true },
        config: { type: DataTypes.JSON, allowNull: false },
        version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
        changedBy: { type: DataTypes.UUID, allowNull: false },
        activatedAt: DataTypes.DATE,
        lastTickAt: DataTypes.DATE,
    }, { tableName: 'staff_attendance_policies', timestamps: true });
    const Case = sequelize.define('StaffAttendanceCase', {
        ...common, id: { type: DataTypes.STRING(64), primaryKey: true },
        userId: { type: DataTypes.UUID, allowNull: false }, date: { type: DataTypes.DATEONLY, allowNull: false },
        status: { type: DataTypes.STRING(24), allowNull: false, defaultValue: 'pending_review' },
        presenceObserved: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        consecutiveDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
        reviewRequired: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        reviewedBy: DataTypes.UUID, reviewedAt: DataTypes.DATE, reason: DataTypes.STRING(30),
        version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    }, { tableName: 'staff_attendance_cases', timestamps: true,
        indexes: [{ fields: ['tenantId', 'date'] }, { unique: true, fields: ['panelKey', 'userId', 'date'] }] });
    const Notice = sequelize.define('StaffAttendanceNotice', {
        ...common, id: { type: DataTypes.STRING(64), primaryKey: true },
        caseId: { type: DataTypes.STRING(64), allowNull: false },
        channel: { type: DataTypes.STRING(16), allowNull: false },
        senderType: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'system' },
        recipientKey: { type: DataTypes.STRING(64), allowNull: false, unique: true },
        state: { type: DataTypes.STRING(24), allowNull: false, defaultValue: 'started' },
        providerMessageId: DataTypes.STRING(255),
    }, { tableName: 'staff_attendance_notices', timestamps: true,
        indexes: [{ unique: true, fields: ['caseId', 'channel'] }] });
    const ManualReminder = sequelize.define('StaffManualReminder', {
        ...common, id: { type: DataTypes.UUID, primaryKey: true },
        userId: { type: DataTypes.UUID, allowNull: false }, requestedBy: { type: DataTypes.UUID, allowNull: false },
        kind: { type: DataTypes.STRING(16), allowNull: false },
        cooldownKey: { type: DataTypes.STRING(64), allowNull: false, unique: true },
        senderType: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'system' },
        state: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'processing' },
        deliveries: { type: DataTypes.JSON, allowNull: false, defaultValue: {} },
    }, { tableName: 'staff_manual_reminders', timestamps: true, indexes: [{ fields: ['tenantId', 'userId'] }] });
    return { Policy, Case, Notice, ManualReminder };
};
