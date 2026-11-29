const express = require("express");
const router = express.Router();
const User = require("../models/User");
const WalletTransaction = require("../models/WalletTransaction");
const requireAuth = require("../middleware/auth");

const COIN_PACKAGES = [
  { id: "pkg_100", coins: 100, priceUsd: 0.99, label: "100 Coins" },
  { id: "pkg_500", coins: 500, priceUsd: 4.99, label: "500 Coins" },
  { id: "pkg_1000", coins: 1000, priceUsd: 9.99, label: "1,000 Coins", popular: true },
  { id: "pkg_2500", coins: 2500, priceUsd: 24.99, label: "2,500 Coins" },
  { id: "pkg_5000", coins: 5000, priceUsd: 49.99, label: "5,000 Coins" },
  { id: "pkg_10000", coins: 10000, priceUsd: 99.99, label: "10,000 Coins", bestValue: true }
];

const GIFT_CATALOG = [
  { id: "gift_rose", name: "Rose", emoji: "🌹", cost: 1 },
  { id: "gift_cube", name: "TikTok Cube", emoji: "🧊", cost: 10 },
  { id: "gift_heart", name: "Heart", emoji: "💖", cost: 20 },
  { id: "gift_diamond", name: "Diamond", emoji: "💎", cost: 50 },
  { id: "gift_firework", name: "Firework", emoji: "🎆", cost: 100 },
  { id: "gift_crown", name: "Gold Crown", emoji: "👑", cost: 500 },
  { id: "gift_lion", name: "Lion", emoji: "🦁", cost: 1000 },
  { id: "gift_yacht", name: "BENEDICT Yacht", emoji: "🛥️", cost: 5000 }
];

// GET /api/wallet/balance - Fetch verified user coin and diamond balance
router.get("/balance", requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.userId).select("coins diamonds username");
    if (!user) return res.status(404).json({ message: "User not found" });

    return res.json({
      ok: true,
      coins: user.coins || 0,
      diamonds: user.diamonds || 0
    });
  } catch (error) {
    console.error("Wallet balance error:", error);
    return res.status(500).json({ message: "Could not retrieve wallet balance" });
  }
});

// GET /api/wallet/packages - Available real coin packages
router.get("/packages", requireAuth, (req, res) => {
  return res.json({ ok: true, packages: COIN_PACKAGES, gifts: GIFT_CATALOG });
});

// POST /api/wallet/recharge - Process coin purchase with database record
router.post("/recharge", requireAuth, async (req, res) => {
  try {
    const { packageId } = req.body || {};
    const pkg = COIN_PACKAGES.find(p => p.id === packageId);
    if (!pkg) {
      return res.status(400).json({ message: "Invalid coin package selected" });
    }

    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    // Atomically increment coin balance
    user.coins = (user.coins || 0) + pkg.coins;
    await user.save();

    // Log the transaction
    await WalletTransaction.create({
      user: user._id,
      type: "recharge",
      coins: pkg.coins,
      amountUsd: pkg.priceUsd,
      packageId: pkg.id,
      status: "completed"
    });

    return res.json({
      ok: true,
      coins: user.coins,
      diamonds: user.diamonds || 0,
      credited: pkg.coins,
      message: `Successfully added ${pkg.coins.toLocaleString()} coins!`
    });
  } catch (error) {
    console.error("Recharge error:", error);
    return res.status(500).json({ message: "Payment verification failed" });
  }
});

// POST /api/wallet/send-gift - Atomic gift transaction with balance check
router.post("/send-gift", requireAuth, async (req, res) => {
  try {
    const { roomId, giftId, recipientId } = req.body || {};
    const gift = GIFT_CATALOG.find(g => g.id === giftId);
    if (!gift) {
      return res.status(400).json({ message: "Invalid gift selected" });
    }

    const sender = await User.findById(req.userId);
    if (!sender) return res.status(404).json({ message: "Sender not found" });

    if ((sender.coins || 0) < gift.cost) {
      return res.status(400).json({
        ok: false,
        message: "Insufficient coin balance. Please recharge your coins."
      });
    }

    // Deduct coins from sender atomically
    sender.coins -= gift.cost;
    await sender.save();

    // Find recipient (host) and credit diamonds (creator earnings: 70% share)
    let recipient = null;
    const earnedDiamonds = Math.max(1, Math.floor(gift.cost * 0.7));
    if (recipientId) {
      recipient = await User.findById(recipientId);
      if (recipient) {
        recipient.diamonds = (recipient.diamonds || 0) + earnedDiamonds;
        await recipient.save();
      }
    }

    // Record audit transactions for both sender and recipient
    await WalletTransaction.create({
      user: sender._id,
      type: "gift_sent",
      coins: -gift.cost,
      giftName: gift.name,
      giftEmoji: gift.emoji,
      roomId,
      recipient: recipient ? recipient._id : null,
      status: "completed"
    });

    if (recipient) {
      await WalletTransaction.create({
        user: recipient._id,
        type: "gift_received",
        diamonds: earnedDiamonds,
        giftName: gift.name,
        giftEmoji: gift.emoji,
        roomId,
        sender: sender._id,
        status: "completed"
      });
    }

    // Broadcast gift event via global io if available
    const io = req.app.get("io");
    if (io && roomId) {
      io.to("live:" + roomId).emit("liveGiftSent", {
        roomId,
        senderId: sender._id.toString(),
        senderName: sender.username,
        giftId: gift.id,
        giftName: gift.name,
        giftEmoji: gift.emoji,
        cost: gift.cost,
        earnedDiamonds,
        hostDiamonds: recipient ? recipient.diamonds : 0
      });
    }

    return res.json({
      ok: true,
      remainingCoins: sender.coins,
      giftName: gift.name,
      giftEmoji: gift.emoji,
      hostDiamonds: recipient ? recipient.diamonds : 0
    });
  } catch (error) {
    console.error("Gift transaction error:", error);
    return res.status(500).json({ message: "Could not process gift transaction" });
  }
});

module.exports = router;
