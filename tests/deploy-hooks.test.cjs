const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const read = (file) => readFileSync(path.join(__dirname, "..", file), "utf8");

test("the public deployment has no shared-account storage, secrets, auth or sync hook", () => {
    for (const file of ["azure.yaml", "infra/main.bicep", "infra/modules/container-app.bicep", "infra/main.parameters.json", "Dockerfile"]) {
        assert.doesNotMatch(read(file), /WATTPILOT_KEY|entraClient|sync-job|wattpilot-sync|keyVault|storageAccount|postdeploy|authConfigs/);
    }
    assert.match(read("AZD-SETUP.md"), /Keep existing authentication enabled/);
    assert.match(read("AZD-SETUP.md"), /Only then disable/);
});
