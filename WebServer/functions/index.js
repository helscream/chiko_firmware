const {onRequest} = require("firebase-functions/v2/https");
const {initializeApp} = require("firebase-admin/app");
const {getAuth} = require("firebase-admin/auth");
const {getDatabase} = require("firebase-admin/database");
const {mutateRobot} = require("./robot-access");

initializeApp();

exports.manageRobot = onRequest({region: "us-central1", maxInstances: 4, concurrency: 1}, async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({error: "Method not allowed."});
  try {
    const token = (req.get("authorization") || "").match(/^Bearer (.+)$/);
    if (!token) return res.status(401).json({error: "Sign in to continue."});
    let identity;
    try {
      identity = await getAuth().verifyIdToken(token[1]);
    } catch (error) {
      if (String(error.code || "").startsWith("auth/")) return res.status(401).json({error: "Your session has expired. Sign in again."});
      throw error;
    }
    if (identity.firebase?.sign_in_provider === "anonymous") {
      return res.status(403).json({error: "A user account is required."});
    }
    const {robotId, operation, payload = {}} = req.body || {};
    if (Number(req.get("content-length") || 0) > 65536 ||
        Buffer.byteLength(JSON.stringify(req.body || {})) > 65536) {
      return res.status(413).json({error: "Request is too large."});
    }
    if (typeof robotId !== "string" || !/^[A-Za-z0-9_-]{20,128}$/.test(robotId) ||
        typeof operation !== "string" || !payload || typeof payload !== "object" ||
        Array.isArray(payload)) {
      return res.status(400).json({error: "Invalid request."});
    }
    const db = getDatabase();
    const robotRef = db.ref(`robots/${robotId}`);
    const current = (await robotRef.once("value")).val();
    let target;
    if (operation === "setMember" || operation === "removeMember") {
      if (!current || (current.ownerUid !== identity.uid &&
          current.members?.[identity.uid]?.role !== "admin")) {
        return res.status(403).json({error: "Administrator access is required."});
      }
      if (payload.uid) {
        if (typeof payload.uid !== "string" || payload.uid.length > 128 ||
            /[.#$\[\]/\u0000-\u001f\u007f]/.test(payload.uid)) {
          return res.status(400).json({error: "Invalid account."});
        }
        if (operation === "removeMember") target = {uid: payload.uid};
        else {
          if (!current.members?.[payload.uid]) return res.status(400).json({error: "Account is not a member."});
          target = await getAuth().getUser(payload.uid);
        }
      } else {
        if (operation === "removeMember" || typeof payload.email !== "string" || payload.email.length > 254) {
          return res.status(400).json({error: "Enter a valid account email."});
        }
        try {
          target = await getAuth().getUserByEmail(payload.email.trim());
        } catch (error) {
          if (error.code === "auth/user-not-found") {
            return res.status(404).json({error: "No account exists for this email."});
          }
          throw error;
        }
      }
      if (operation === "setMember" && (target.disabled || !target.emailVerified)) {
        return res.status(400).json({error: "The account must be enabled and its email verified."});
      }
    }
    const revision = operation === "saveFace" || target ? robotRef.child("faceMeta").push().key : "";
    let result;
    let listener;
    try {
      await new Promise((resolve, reject) => {
        listener = robotRef.on("value", resolve, reject);
      });
      await robotRef.transaction((robot) => {
        const changed = mutateRobot(robot, identity.uid, operation, payload, target, revision);
        result = changed.result;
        return changed.robot;
      }, undefined, false);
    } finally {
      if (listener) robotRef.off("value", listener);
    }
    if (target) {
      const index = db.ref(`users/${target.uid}/robotIds/${robotId}`);
      try {
        let synchronized = false;
        for (let attempt = 0; attempt < 5; attempt++) {
          const before = (await robotRef.once("value")).val();
          if (before?.members?.[target.uid]) await index.set(true);
          else await index.remove();
          const after = (await robotRef.child(`memberIndexRevision/${target.uid}`).once("value")).val();
          if (after === before?.memberIndexRevision?.[target.uid]) {
            synchronized = true;
            break;
          }
        }
        if (!synchronized) throw new Error("Member access changed repeatedly during synchronization.");
      } catch (error) {
        console.error("Robot access changed but the account's robot list could not be synchronized:", error);
        return res.status(503).json({error: "Access changed, but the account's robot list could not be synchronized. Retry this change."});
      }
    }
    return res.json(result || {ok: true});
  } catch (error) {
    if (error.code === "permission-denied") return res.status(403).json({error: error.message});
    if (error.code === "invalid-argument") return res.status(400).json({error: error.message});
    console.error("Robot management request failed:", error);
    return res.status(500).json({error: "Unable to update the robot. Please try again."});
  }
});
