const mongoose = require("mongoose");

const coinLotSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    index: true
  },
  lotId: {
    type: String,
    required: true,
    unique: true
  },
  initialCoins: {
    type: Number,
    required: true,
    min: 1
  },
  remainingCoins: {
    type: Number,
    required: true,
    min: 0
  },
  status: {
    type: String,
    enum: ["active", "depleted", "expired"],
    default: "active",
    index: true
  },
  source: {
    type: String,
    enum: ["recharge", "bonus", "gift_earnings", "admin_grant"],
    default: "recharge"
  },
  paymentTransactionId: {
    type: String,
    default: null
  },
  expiresAt: {
    type: Date,
    default: null
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true
  }
});

coinLotSchema.index({ userId: 1, status: 1, createdAt: 1 });

/**
 * Deduct coins from user's active coin lots in FIFO order.
 * If user has coin lots, depletes them sequentially.
 */
coinLotSchema.statics.deductFromLots = async function(userId, amount, options = {}) {
  const session = options.session || null;
  const query = this.find({
    userId,
    status: "active",
    remainingCoins: { $gt: 0 }
  }).sort({ createdAt: 1 });

  if (session) {
    query.session(session);
  }

  const activeLots = await query;
  let needed = amount;
  const lotDeductions = [];

  for (const lot of activeLots) {
    if (needed <= 0) break;
    const deduct = Math.min(lot.remainingCoins, needed);
    lot.remainingCoins -= deduct;
    needed -= deduct;

    if (lot.remainingCoins === 0) {
      lot.status = "depleted";
    }

    if (session) {
      await lot.save({ session });
    } else {
      await lot.save();
    }

    lotDeductions.push({
      lotId: lot.lotId,
      coinsDeducted: deduct,
      remainingAfter: lot.remainingCoins
    });
  }

  return {
    coveredByLots: amount - needed,
    remainingUncovered: needed,
    lotDeductions
  };
};

module.exports = mongoose.model("CoinLot", coinLotSchema);
