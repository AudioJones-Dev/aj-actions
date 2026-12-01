import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { validateConsumerContract } from "./validate-consumer.mjs";

function withTempWorkspace(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ontos-validate-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const VALID_MANIFEST = {
  ontos: {
    application_id: "sample-consumer",
    version: "0.2.0",
    domains: ["knowledge"],
    owned_entities: [],
    consumed_entities: ["ontos:knowledge_artifact", "ontos:event"],
    compatibility_policy: "pinned",
  },
};

test("accepts valid manifest with release lock and schemas dir", () => {
  withTempWorkspace((dir) => {
    const schemasDir = path.join(dir, "schemas", "ontos");
    fs.mkdirSync(schemasDir, { recursive: true });
    fs.writeFileSync(path.join(schemasDir, "ontos.consumer.json"), JSON.stringify(VALID_MANIFEST));
    fs.writeFileSync(
      path.join(schemasDir, "ONTOS_RELEASE.json"),
      JSON.stringify({
        release_tag: "v0.2.0",
        version: "0.2.0",
        bundle_sha256: "2ddbabf2bfb6b4ac842c5eb3d6c6c172e25483f5f9d44c32263abdb8e6134070",
        pinned_schemas: ["consumer-manifest.schema.json"],
      }),
    );
    fs.writeFileSync(
      path.join(schemasDir, "consumer-manifest.schema.json"),
      JSON.stringify({ $schema: "https://json-schema.org/draft/2020-12/schema", type: "object" }),
    );

    const result = validateConsumerContract({
      manifestPath: "schemas/ontos/ontos.consumer.json",
      releaseLockPath: "schemas/ontos/ONTOS_RELEASE.json",
      schemasDir: "schemas/ontos",
      cwd: dir,
    });
    assert.equal(result.application_id, "sample-consumer");
    assert.equal(result.version, "0.2.0");
    assert.equal(result.checked_schemas, 1);
  });
});

test("rejects unpinned version when compatibility_policy is pinned", () => {
  withTempWorkspace((dir) => {
    const bad = structuredClone(VALID_MANIFEST);
    bad.ontos.version = "^0.2.0";
    fs.writeFileSync(path.join(dir, "ontos.consumer.json"), JSON.stringify(bad));
    assert.throws(
      () => validateConsumerContract({ manifestPath: "ontos.consumer.json", cwd: dir }),
      /must be an exact x\.y\.z version/,
    );
  });
});

test("rejects unknown fields and invalid entity prefixes", () => {
  withTempWorkspace((dir) => {
    const bad = structuredClone(VALID_MANIFEST);
    bad.ontos.extra_field = true;
    bad.ontos.consumed_entities = ["bad:entity"];
    fs.writeFileSync(path.join(dir, "ontos.consumer.json"), JSON.stringify(bad));
    assert.throws(
      () => validateConsumerContract({ manifestPath: "ontos.consumer.json", cwd: dir }),
      /additionalProperties: false/,
    );
  });
});

test("rejects release lock version mismatch", () => {
  withTempWorkspace((dir) => {
    fs.writeFileSync(path.join(dir, "ontos.consumer.json"), JSON.stringify(VALID_MANIFEST));
    fs.writeFileSync(
      path.join(dir, "ONTOS_RELEASE.json"),
      JSON.stringify({ release_tag: "v0.1.0", version: "0.1.0" }),
    );
    assert.throws(
      () =>
        validateConsumerContract({
          manifestPath: "ontos.consumer.json",
          releaseLockPath: "ONTOS_RELEASE.json",
          cwd: dir,
        }),
      /does not satisfy manifest version/,
    );
  });
});

test("honors requirePinnedVersion=false when matching release lock", () => {
  withTempWorkspace((dir) => {
    const rangedPinned = structuredClone(VALID_MANIFEST);
    rangedPinned.ontos.version = "^1.2.0";
    fs.writeFileSync(path.join(dir, "ontos.consumer.json"), JSON.stringify(rangedPinned));
    fs.writeFileSync(path.join(dir, "ONTOS_RELEASE.json"), JSON.stringify({ version: "1.2.0" }));
    const res = validateConsumerContract({
      manifestPath: "ontos.consumer.json",
      releaseLockPath: "ONTOS_RELEASE.json",
      requirePinnedVersion: false,
      cwd: dir,
    });
    assert.equal(res.version, "^1.2.0");
  });
});

test("accepts compatible minor/patch release locks for minor_compatible ranges", () => {
  withTempWorkspace((dir) => {
    const caretManifest = structuredClone(VALID_MANIFEST);
    caretManifest.ontos.compatibility_policy = "minor_compatible";
    caretManifest.ontos.version = "^1.2.0";
    fs.writeFileSync(path.join(dir, "ontos.consumer.json"), JSON.stringify(caretManifest));
    fs.writeFileSync(path.join(dir, "ONTOS_RELEASE.json"), JSON.stringify({ version: "1.3.0" }));
    const res1 = validateConsumerContract({
      manifestPath: "ontos.consumer.json",
      releaseLockPath: "ONTOS_RELEASE.json",
      cwd: dir,
    });
    assert.equal(res1.version, "^1.2.0");

    fs.writeFileSync(path.join(dir, "ONTOS_RELEASE.json"), JSON.stringify({ version: "2.0.0" }));
    assert.throws(
      () =>
        validateConsumerContract({
          manifestPath: "ontos.consumer.json",
          releaseLockPath: "ONTOS_RELEASE.json",
          cwd: dir,
        }),
      /does not satisfy manifest version/,
    );

    const tildeManifest = structuredClone(VALID_MANIFEST);
    tildeManifest.ontos.compatibility_policy = "minor_compatible";
    tildeManifest.ontos.version = "~1.2.0";
    fs.writeFileSync(path.join(dir, "ontos.consumer.json"), JSON.stringify(tildeManifest));
    fs.writeFileSync(path.join(dir, "ONTOS_RELEASE.json"), JSON.stringify({ version: "1.2.1" }));
    const res2 = validateConsumerContract({
      manifestPath: "ontos.consumer.json",
      releaseLockPath: "ONTOS_RELEASE.json",
      cwd: dir,
    });
    assert.equal(res2.version, "~1.2.0");

    fs.writeFileSync(path.join(dir, "ONTOS_RELEASE.json"), JSON.stringify({ version: "1.3.0" }));
    assert.throws(
      () =>
        validateConsumerContract({
          manifestPath: "ontos.consumer.json",
          releaseLockPath: "ONTOS_RELEASE.json",
          cwd: dir,
        }),
      /does not satisfy manifest version/,
    );
  });
});

test("honors requirePinnedVersion=false when matching release lock", () => {
  withTempWorkspace((dir) => {
    const rangedPinned = structuredClone(VALID_MANIFEST);
    rangedPinned.ontos.version = "^1.2.0";
    fs.writeFileSync(path.join(dir, "ontos.consumer.json"), JSON.stringify(rangedPinned));
    fs.writeFileSync(path.join(dir, "ONTOS_RELEASE.json"), JSON.stringify({ version: "1.2.0" }));
    const res = validateConsumerContract({
      manifestPath: "ontos.consumer.json",
      releaseLockPath: "ONTOS_RELEASE.json",
      requirePinnedVersion: false,
      cwd: dir,
    });
    assert.equal(res.version, "^1.2.0");
  });
});
