const { writeFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { join } = require("node:path");

class PilotReporter {
  onBegin(config, suite) {
    this.workers = config.workers;
    this.tests = suite.allTests();
  }

  onEnd(result) {
    const report = {
      workers: this.workers,
      command: process.argv.slice(2),
      durationMs: result.duration,
      status: result.status,
      tests: this.tests.map((test) => ({
        id: test.id,
        title: test.titlePath(),
        outcome: test.outcome(),
        attempts: test.results.map(({ status, retry }) => ({ status, retry })),
      })),
    };
    writeFileSync(join(process.env.PLAYWRIGHT_BENCHMARK_DIR, randomUUID() + ".json"), JSON.stringify(report));
  }
}

module.exports = PilotReporter;
