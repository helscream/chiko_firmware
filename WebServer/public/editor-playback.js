(function () {
  "use strict";

  class EditorPlayback {
    constructor() {
      this.index = -1;
      this.stopping = false;
      this.settledAfter = 0;
      this.generation = 0;
      this.message = "";
    }

    start(index) {
      this.index = index;
      this.stopping = false;
      this.settledAfter = 0;
      this.message = "Starting; use Stop if needed.";
      return ++this.generation;
    }

    started(generation, result) {
      if (generation !== this.generation) return;
      this.settledAfter = Number(result.completedAt) || 0;
      this.message = "Start confirmed; waiting for robot status.";
    }

    startFailed(generation, error) {
      if (generation !== this.generation) return;
      this.message = "Start not confirmed; the robot may be moving. Use Stop and check the robot: " + error;
    }

    stop() {
      this.stopping = true;
      this.settledAfter = 0;
      this.message = "Sending Stop; check the robot.";
      return ++this.generation;
    }

    stopped(generation, result) {
      if (generation !== this.generation) return;
      this.settledAfter = Number(result.completedAt) || 0;
      this.message = "Stop accepted; waiting for the Exit routine and robot status.";
    }

    stopFailed(generation, error) {
      if (generation !== this.generation) return;
      this.message = "Stop not confirmed; check the robot and use the physical power button if enabled: " + error;
    }

    reset() {
      const generation = this.stop();
      this.message = "Requesting Stop, Exit, and zero position; check the robot.";
      return generation;
    }

    resetAccepted(generation, result) {
      if (generation !== this.generation) return;
      this.settledAfter = Number(result.completedAt) || 0;
      this.message = "Reset accepted; waiting for Exit, zero position, and robot status.";
    }

    resetFailed(generation, error) {
      if (generation !== this.generation) return;
      this.message = "Reset not confirmed; the robot may be moving. Use Stop and check the robot: " + error;
    }

    observe(lastSeen, running, otherRunning) {
      if (this.settledAfter > 0 && lastSeen > this.settledAfter) {
        if (running < 0 && otherRunning < 0) {
          this.index = -1;
          this.stopping = false;
          this.settledAfter = 0;
          this.message = "";
        } else if (!this.stopping && running === this.index) {
          this.message = "";
        }
      }
    }

    active(index, running) {
      return index >= 0 && (index === running || index === this.index);
    }

    uncertain() {
      return this.index >= 0 || this.stopping;
    }
  }

  function snapshot(fields, roots) {
    const values = (node) => [...node.querySelectorAll("input,select")].map((input) =>
      input.type === "checkbox" ? input.checked : input.value);
    return JSON.stringify({
      fields: fields.map((input) => input.type === "checkbox" ? input.checked : input.value),
      sections: roots.map((root) => [...root.children].map((row) => ({
        type: row.dataset.separator ? "separator" : (row.dataset.type || "step"),
        values: values(row),
      }))),
    });
  }

  window.ChikoEditorPlayback = EditorPlayback;
  window.ChikoEditorSnapshot = snapshot;
})();
