import { describe, expect, test } from "bun:test";
import {
  detectTestCommand,
  normalizeCommand,
  parseTestCounts,
} from "../src/server/report/test-detect";

describe("detectTestCommand", () => {
  test("mengenali seluruh framework tes yang didukung", () => {
    const cases: [string, string][] = [
      ["bun test", "bun"],
      ["bun test tests/report-rules.test.ts", "bun"],
      ["npm test", "npm"],
      ["pnpm test", "npm"],
      ["yarn test", "npm"],
      ["npm run test", "npm"],
      ["vitest", "vitest"],
      ["npx vitest run", "vitest"],
      ["jest --ci", "jest"],
      ["./node_modules/.bin/jest", "jest"],
      ["go test ./...", "go"],
      ["phpunit", "phpunit"],
      ["vendor/bin/phpunit tests/Unit", "phpunit"],
      ["./vendor/bin/phpunit", "phpunit"],
      ["php artisan test --filter=Login", "artisan"],
      ["pest", "pest"],
      ["./vendor/bin/pest", "pest"],
      ["mvn test", "maven"],
      ["mvn verify", "maven"],
      ["./mvnw clean test", "maven"],
      ["./mvnw -B verify", "maven"],
      ["gradle test", "gradle"],
      ["./gradlew test", "gradle"],
      ["./gradlew :api:test", "gradle"],
      ["pytest -q", "pytest"],
      ["python -m pytest tests/", "pytest"],
      ["python3 -m pytest", "pytest"],
      ["cargo test", "cargo"],
      ["cargo test --workspace", "cargo"],
    ];

    for (const [cmd, expected] of cases) {
      expect(detectTestCommand(cmd)).toBe(expected);
    }
  });

  test("mengenali perintah tes setelah cd, env var, timeout, dan rangkaian shell", () => {
    expect(detectTestCommand("cd backend && go test ./...")).toBe("go");
    expect(detectTestCommand("CI=1 NODE_ENV=test bun test")).toBe("bun");
    expect(detectTestCommand("timeout 60 pytest -v")).toBe("pytest");
    expect(detectTestCommand("cd api; FOO=bar timeout -k 5 30s ./vendor/bin/phpunit")).toBe(
      "phpunit",
    );
    expect(detectTestCommand("cargo fmt --check && cargo test | tee test.log")).toBe("cargo");
  });

  test("menolak perintah non-tes", () => {
    const negatives = [
      "",
      "   ",
      "git log --grep test",
      "cat test.go",
      "ls tests",
      "echo 'bun test'",
      "grep -rn pytest src/",
      "mvn compile",
      "./gradlew assemble",
      "cd api && git status",
    ];

    for (const cmd of negatives) {
      expect(detectTestCommand(cmd)).toBeUndefined();
    }
  });
});

describe("parseTestCounts", () => {
  test("mengurai keluaran bun", () => {
    expect(parseTestCounts("bun", " 12 pass\n 1 fail\n 2 skip\n")).toEqual({
      passed: 12,
      failed: 1,
      skipped: 2,
    });
    expect(parseTestCounts("bun", "8 pass, 0 fail")).toEqual({
      passed: 8,
      failed: 0,
    });
  });

  test("mengurai keluaran go verbose dan mengembalikan kosong untuk paket saja", () => {
    const verbose = [
      "=== RUN   TestA",
      "--- PASS: TestA (0.00s)",
      "=== RUN   TestB",
      "    --- PASS: TestB/sub (0.00s)",
      "=== RUN   TestC",
      "--- FAIL: TestC (0.01s)",
      "=== RUN   TestD",
      "--- SKIP: TestD (0.00s)",
      "FAIL",
    ].join("\n");
    expect(parseTestCounts("go", verbose)).toEqual({
      passed: 2,
      failed: 1,
      skipped: 1,
    });

    expect(parseTestCounts("go", "ok  \texample.com/pkg\t0.012s\n")).toEqual({});
    expect(parseTestCounts("go", "FAIL\texample.com/pkg\t0.012s\n")).toEqual({});
  });

  test("mengurai keluaran phpunit", () => {
    expect(parseTestCounts("phpunit", "OK (17 tests, 42 assertions)")).toEqual({
      passed: 17,
    });
    expect(
      parseTestCounts(
        "phpunit",
        "FAILURES!\nTests: 17, Assertions: 40, Failures: 1, Skipped: 2.",
      ),
    ).toEqual({
      passed: 14,
      failed: 1,
      skipped: 2,
    });
  });

  test("mengurai keluaran artisan dan pest", () => {
    expect(parseTestCounts("artisan", "  Tests:  2 skipped, 17 passed (40 assertions)")).toEqual({
      passed: 17,
      skipped: 2,
    });
    expect(parseTestCounts("pest", "Tests: 1 failed, 2 skipped, 10 passed")).toEqual({
      passed: 10,
      failed: 1,
      skipped: 2,
    });
  });

  test("mengurai keluaran jest dan vitest", () => {
    expect(
      parseTestCounts("jest", "Test Suites: 2 passed\nTests: 1 failed, 2 skipped, 30 passed, 33 total"),
    ).toEqual({
      passed: 30,
      failed: 1,
      skipped: 2,
    });
    expect(
      parseTestCounts("vitest", " Test Files  1 passed (1)\n      Tests  2 skipped | 15 passed (17)"),
    ).toEqual({
      passed: 15,
      skipped: 2,
    });
  });

  test("mengurai keluaran pytest", () => {
    expect(parseTestCounts("pytest", "== 3 passed, 1 skipped, 1 failed in 0.2s ==")).toEqual({
      passed: 3,
      failed: 1,
      skipped: 1,
    });
    expect(parseTestCounts("pytest", "=== 2 passed, 1 failed, 1 error in 0.15s ===")).toEqual({
      passed: 2,
      failed: 2,
    });
  });

  test("mengurai keluaran maven dan menghitung errors sebagai failed", () => {
    const out = [
      "[INFO] Tests run: 3, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.1 s",
      "[INFO] Results:",
      "[INFO] Tests run: 10, Failures: 1, Errors: 2, Skipped: 2",
    ].join("\n");
    expect(parseTestCounts("maven", out)).toEqual({
      passed: 5,
      failed: 3,
      skipped: 2,
    });
  });

  test("mengembalikan objek kosong bila keluaran tidak terurai", () => {
    expect(parseTestCounts("bun", "semua selesai tanpa ringkasan angka")).toEqual({});
    expect(parseTestCounts("gradle", "BUILD SUCCESSFUL in 2s")).toEqual({});
    expect(parseTestCounts("pytest", "")).toEqual({});
  });
});

describe("normalizeCommand", () => {
  test("merapikan spasi berlebih untuk perbandingan perintah", () => {
    expect(normalizeCommand("  go   test\t ./...\n")).toBe("go test ./...");
  });
});
