const fs = require("node:fs");
const path = require("node:path");

async function loadDatabaseRules(host, namespace) {
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) {
    throw new Error("Tests require a local database emulator.");
  }
  const rules = fs.readFileSync(path.join(__dirname, "../WebServer/database.rules.json"));
  const response = await fetch(`http://${host}/.settings/rules.json?ns=${namespace}`, {
    method: "PUT",
    headers: {Authorization: "Bearer owner", "Content-Type": "application/json"},
    body: rules,
  });
  if (!response.ok) throw new Error(`Unable to load emulator rules: ${response.status}`);
}

module.exports = {loadDatabaseRules};
