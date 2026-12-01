import mongoose from "mongoose";
import { MarketSnapshot } from "./MarketSnapshot.js";

export async function connectToDatabase() {
  const uri = process.env.MONGODB_URI?.trim();

  if (!uri) {
    console.info("MONGODB_URI is empty; market snapshots will stay in memory.");
    return false;
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8_000 });
  console.info("Connected to MongoDB.");
  return true;
}

export async function readSavedSnapshot() {
  if (mongoose.connection.readyState !== 1) return null;

  const document = await MarketSnapshot.findById("latest").lean();
  if (!document) return null;

  const markets = document.markets.map((market) => ({
    ...market,
    quoteAsset: market.quoteAsset || "USDT",
  }));

  return {
    updatedAt: document.updatedAt,
    markets,
    quoteAssets: [...new Set(markets.map(({ quoteAsset }) => quoteAsset))].sort(),
  };
}

export async function saveSnapshot(snapshot) {
  if (mongoose.connection.readyState !== 1) return;

  await MarketSnapshot.findByIdAndUpdate(
    "latest",
    {
      $set: {
        updatedAt: snapshot.updatedAt,
        markets: snapshot.markets,
      },
    },
    { upsert: true, runValidators: true },
  );
}
