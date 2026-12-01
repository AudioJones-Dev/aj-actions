import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const ALLOWED_DOMAINS = new Set([
  "identity",
  "business",
  "work",
  "agents",
  "governance",
  "assurance",
  "knowledge",
  "integration",
  "infrastructure",
]);

const ALLOWED_POLICIES = new Set(["pinned", "minor_compatible"]);
const REQUIRED_ONTOS_KEYS = [
  "application_id",
  "version",
  "domains",
  "owned_entities",
  "consumed_entities",
  "compatibility_policy",
];

const APP_ID_RE = /^[a-z][a-z0-9-]*$/;
const VERSION_RE = /^(\^|~)?[0-9]+\.[0-9]+\.[0-9]+$/;
const EXACT_VERSION_RE = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const ENTITY_RE = /^ontos:[a-z][a-z0-9_]*$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

function parseExactSemver(v) {
  if (typeof v !== "string" || !EXACT_VERSION_RE.test(v)) return null;
  const [major, minor, patch] = v.split(".").map(Number);
  return { major, minor, patch };
}

function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

export function satisfiesVersionSpec(lockVersion, manifestSpec) {
  const lock = parseExactSemver(lockVersion);
  if (!lock || typeof manifestSpec !== "string" || !VERSION_RE.test(manifestSpec)) {
    return false;
  }
  const prefix = manifestSpec[0] === "^" || manifestSpec[0] === "~" ? manifestSpec[0] : "";
  const base = parseExactSemver(prefix ? manifestSpec.slice(1) : manifestSpec);
  if (!base) return false;
  if (prefix === "") {
    return compareSemver(lock, base) === 0;
  }
  if (compareSemver(lock, base) < 0) return false;
  if (prefix === "~") {
    return lock.major === base.major && lock.minor === base.minor;
  }
  // Caret (^) semver semantics:
  if (base.major > 0) return lock.major === base.major;
  if (base.minor > 0) return lock.major === 0 && lock.minor === base.minor;
  return lock.major === 0 && lock.minor === 0 && lock.patch === base.patch;
}

function readJson(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} not found at ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, "utf8");
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`${label} is not valid JSON (${filePath}): ${err.message}`);
  }
}

function assertUniqueStringArray(value, field, errors, validator, message) {
  if (!Array.isArray(value)) {
    errors.push(`${field} must be an array`);
    return;
  }
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== "string" || !validator(item)) {
      errors.push(`${field} contains invalid entry ${JSON.stringify(item)}: ${message}`);
    } else if (seen.has(item)) {
      errors.push(`${field} contains duplicate entry ${JSON.stringify(item)}`);
    } else {
      seen.add(item);
    }
  }
}

export function validateConsumerContract({
  manifestPath,
  releaseLockPath = "",
  schemasDir = "",
  requirePinnedVersion = true,
  cwd = process.cwd(),
}) {
  const errors = [];
  const resolvedManifest = path.resolve(cwd, manifestPath);
  const manifest = readJson(resolvedManifest, "Consumer manifest");

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("Consumer manifest root must be a JSON object");
  }
  const rootKeys = Object.keys(manifest);
  if (rootKeys.length !== 1 || rootKeys[0] !== "ontos") {
    errors.push(`Root must contain only the 'ontos' key (found: ${rootKeys.join(", ") || "none"})`);
  }

  const ontos = manifest.ontos;
  if (!ontos || typeof ontos !== "object" || Array.isArray(ontos)) {
    errors.push("'ontos' must be a JSON object");
  } else {
    for (const key of REQUIRED_ONTOS_KEYS) {
      if (!(key in ontos)) {
        errors.push(`ontos.${key} is required`);
      }
    }
    for (const key of Object.keys(ontos)) {
      if (!REQUIRED_ONTOS_KEYS.includes(key)) {
        errors.push(`ontos.${key} is not allowed (additionalProperties: false)`);
      }
    }

    if (typeof ontos.application_id !== "string" || !APP_ID_RE.test(ontos.application_id)) {
      errors.push("ontos.application_id must match ^[a-z][a-z0-9-]*$");
    }

    if (typeof ontos.version !== "string" || !VERSION_RE.test(ontos.version)) {
      errors.push("ontos.version must match ^(\\^|~)?[0-9]+\\.[0-9]+\\.[0-9]+$");
    }

    if (!ALLOWED_POLICIES.has(ontos.compatibility_policy)) {
      errors.push("ontos.compatibility_policy must be 'pinned' or 'minor_compatible'");
    }

    if (
      requirePinnedVersion &&
      ontos.compatibility_policy === "pinned" &&
      typeof ontos.version === "string" &&
      !EXACT_VERSION_RE.test(ontos.version)
    ) {
      errors.push(
        `ontos.version (${ontos.version}) must be an exact x.y.z version when compatibility_policy is 'pinned'`,
      );
    }

    assertUniqueStringArray(
      ontos.domains,
      "ontos.domains",
      errors,
      (d) => ALLOWED_DOMAINS.has(d),
      "must be a canonical ONTOS domain",
    );
    if (Array.isArray(ontos.domains) && ontos.domains.length === 0) {
      errors.push("ontos.domains must contain at least one domain");
    }

    assertUniqueStringArray(
      ontos.owned_entities,
      "ontos.owned_entities",
      errors,
      (e) => ENTITY_RE.test(e),
      "must match ^ontos:[a-z][a-z0-9_]*$",
    );
    assertUniqueStringArray(
      ontos.consumed_entities,
      "ontos.consumed_entities",
      errors,
      (e) => ENTITY_RE.test(e),
      "must match ^ontos:[a-z][a-z0-9_]*$",
    );
  }

  let checkedSchemas = 0;

  if (releaseLockPath) {
    const resolvedLock = path.resolve(cwd, releaseLockPath);
    const lock = readJson(resolvedLock, "Release lock");
    const lockVersion = lock.version || (typeof lock.release_tag === "string" ? lock.release_tag.replace(/^v/, "") : "");
    if (!lockVersion || !EXACT_VERSION_RE.test(lockVersion)) {
      errors.push("Release lock must declare an exact x.y.z 'version' or 'release_tag'");
    } else if (typeof ontos?.version === "string" && VERSION_RE.test(ontos.version)) {
      const matches =
        requirePinnedVersion && ontos.compatibility_policy === "pinned"
          ? lockVersion === ontos.version
          : satisfiesVersionSpec(lockVersion, ontos.version);
      if (!matches) {
        errors.push(`Release lock version (${lockVersion}) does not satisfy manifest version (${ontos.version})`);
      }
    }
    if (lock.bundle_sha256 !== undefined && (typeof lock.bundle_sha256 !== "string" || !SHA256_RE.test(lock.bundle_sha256))) {
      errors.push("Release lock bundle_sha256 must be a 64-character lowercase hex SHA-256");
    }
    if (Array.isArray(lock.pinned_schemas)) {
      const baseDir = schemasDir ? path.resolve(cwd, schemasDir) : path.dirname(resolvedLock);
      for (const file of lock.pinned_schemas) {
        const schemaPath = path.join(baseDir, file);
        if (!fs.existsSync(schemaPath)) {
          errors.push(`Pinned schema listed in release lock is missing: ${file}`);
        }
      }
    }
  }

  if (schemasDir) {
    const resolvedDir = path.resolve(cwd, schemasDir);
    if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
      errors.push(`Schemas directory not found: ${resolvedDir}`);
    } else {
      const files = fs.readdirSync(resolvedDir).filter((f) => f.endsWith(".schema.json"));
      if (files.length === 0) {
        errors.push(`No *.schema.json files found in ${resolvedDir}`);
      }
      for (const file of files) {
        const schema = readJson(path.join(resolvedDir, file), `Schema ${file}`);
        if (typeof schema.$schema !== "string" || !schema.$schema.includes("2020-12")) {
          errors.push(`Schema ${file} must declare a JSON Schema 2020-12 $schema URI`);
        }
        checkedSchemas += 1;
      }
    }
  }

  if (errors.length > 0) {
    throw new Error(`ONTOS consumer validation failed:\n- ${errors.join("\n- ")}`);
  }

  return {
    application_id: ontos.application_id,
    version: ontos.version,
    compatibility_policy: ontos.compatibility_policy,
    checked_schemas: checkedSchemas,
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const manifestPath = process.env.ONTOS_MANIFEST_PATH || "ontos.consumer.json";
  const releaseLockPath = process.env.ONTOS_RELEASE_LOCK_PATH || "";
  const schemasDir = process.env.ONTOS_SCHEMAS_DIR || "";
  const requirePinnedVersion = (process.env.ONTOS_REQUIRE_PINNED_VERSION || "true").toLowerCase() !== "false";

  try {
    const summary = validateConsumerContract({
      manifestPath,
      releaseLockPath,
      schemasDir,
      requirePinnedVersion,
    });
    console.log(
      `[PASS] ONTOS consumer '${summary.application_id}' v${summary.version} (${summary.compatibility_policy}, schemas=${summary.checked_schemas})`,
    );
  } catch (err) {
    console.error(`[FAIL] ${err.message}`);
    process.exit(1);
  }
}
