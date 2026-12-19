// The landing HTML carries a few curated hero photos (baked at build time, see
// lib/landingHeroSeed.ts). Pick this visit's photo, paint it, and start the
// app once the photo is on screen (at most ~1.2 s later; at once when there is
// no seed). The app files are already downloading meanwhile (modulepreload).
// A returning visitor's cached reel still wins, so there is never a
// placeholder-to-photo swap.
//
// The spot catalogue file (lib/landingCatalogSeed.ts) starts downloading at
// the same time, so the tiles do not wait for a cold API.
import { startLandingCatalogSeed } from "./lib/landingCatalogSeed";
import { startLandingHeroSeed } from "./lib/landingHeroSeed";

startLandingCatalogSeed();
void startLandingHeroSeed().then(() => import("./main"));
