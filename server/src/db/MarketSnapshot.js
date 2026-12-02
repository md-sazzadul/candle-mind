import mongoose from "mongoose";

const marketSchema = new mongoose.Schema(
  {
    symbol: { type: String, required: true },
    baseAsset: { type: String, required: true },
    quoteAsset: { type: String, required: true },
    price: { type: String, required: true },
    quoteVolume: { type: String, default: "0" },
  },
  { _id: false },
);

const marketSnapshotSchema = new mongoose.Schema(
  {
    _id: { type: String, default: "latest" },
    updatedAt: { type: Date, required: true },
    markets: { type: [marketSchema], required: true },
  },
  { versionKey: false },
);

export const MarketSnapshot = mongoose.model("MarketSnapshot", marketSnapshotSchema);
