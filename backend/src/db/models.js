import mongoose from 'mongoose';

const options = { strict: true, timestamps: true, versionKey: false };

export const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    roleId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    userType: { type: String, enum: ['admin', 'staff'], required: true },
    status: { type: String, enum: ['active', 'disabled'], default: 'active' },
    securityVersion: { type: Number, default: 1 },
  },
  { ...options, collection: 'users' },
);
userSchema.index({ email: 1 }, { unique: true });

export const clientSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    status: { type: String, index: true },
    industry: String,
    accountOwnerId: mongoose.Schema.Types.ObjectId,
    archivedAt: Date,
  },
  { ...options, collection: 'clients' },
);

export function registerModels(connection) {
  return {
    User: connection.models.User ?? connection.model('User', userSchema),
    Client: connection.models.Client ?? connection.model('Client', clientSchema),
  };
}
