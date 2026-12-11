import { Router } from "express";
import { protect, authorize } from "../middleware/authMiddleware.js";
import { isOfferEvent, readPremiumOffer, trackPremiumOffer } from "../services/premiumOffer.js";

const router = Router();
const accountKey = ({ user }) => `${user.role}:${user._id}`;

router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.use(protect, authorize("talent", "employer"));
router.get("/", async (req, res) => {
  res.json(await readPremiumOffer(accountKey(req)));
});
router.post("/events", async (req, res) => {
  if (!req.body || Object.keys(req.body).length !== 2 || !isOfferEvent(req.body)) {
    return res.status(400).json({ message: "Choose a supported offer feature and action." });
  }
  return res.json(await trackPremiumOffer(accountKey(req), req.body));
});

export default router;
