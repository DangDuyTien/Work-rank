'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

/** Per-user listening summary: total duration and daily streak (Asia/Ho_Chi_Minh). */
const PrivateMediaListenStat = sequelize.define(
  'PrivateMediaListenStat',
  {
    userId: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, allowNull: false, field: 'user_id' },
    totalSeconds: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0, field: 'total_seconds' },
    currentStreak: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0, field: 'current_streak' },
    longestStreak: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0, field: 'longest_streak' },
    lastListenDay: { type: DataTypes.STRING(10), allowNull: true, field: 'last_listen_day' },
  },
  {
    tableName: 'private_media_listen_stats',
    underscored: true,
    timestamps: true,
    createdAt: false,
  },
);

module.exports = PrivateMediaListenStat;
