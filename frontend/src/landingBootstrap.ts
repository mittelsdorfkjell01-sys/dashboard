// The landing HTML carries a few curated hero photos (baked at build time, see
// lib/landingHeroSeed.ts). Pick this visit's photo and start its download
// before the app bundle, then start React immediately. A returning visitor's
// cached reel still wins, so there is never a placeholder-to-photo swap.
import { startLandingHeroSeed } from "./lib/landingHeroSeed";

startLandingHeroSeed();
void import("./main");
