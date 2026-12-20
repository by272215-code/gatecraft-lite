"use strict";

const GRID = 12;
const STORAGE_KEY = "gatecraft-circuit-v1";
const SVG_NS = "http://www.w3.org/2000/svg";

const DEFS = {
  INPUT: { label: "Toggle Input", inputs: 0, outputs: 1, width: 96 },
  AND:   { label: "AND", inputs: 2, outputs: 1, width: 104 },
  OR:    { label: "OR", inputs: 2, outputs: 1, width: 104 },
  NOT:   { label: "NOT", inputs: 1, outputs: 1, width: 104 },
  XOR:   { label: "XOR", inputs: 2, outputs: 1, width: 104 },
  NAND:  { label: "NAND", inputs: 2, outputs: 1, width: 104 },
  NOR:   { label: "NOR", inputs: 2, outputs: 1, width: 104 },
  CLOCK: { label: "Clock", inputs: 0, outputs: 1, width: 96 },
  LED:   { label: "LED", inputs: 1, outputs: 0, width: 96 }
};

const board = document.getElementById("board");
const wireGroup = document.getElementById("wireGroup");
const previewWire = document.getElementById("previewWire");
const statusEl = document.getElementById("status");
const componentCountEl = document.getElementById("componentCount");
const wireCountEl = document.getElementById("wireCount");
const tickCountEl = document.getElementById("tickCount");
const simStatusEl = document.getElementById("simStatus");
const playBtn = document.getElementById("playBtn");
const pauseBtn = document.getElementById("pauseBtn");
const stepBtn = document.getElementById("stepBtn");
const speedRange = document.getElementById("speedRange");
const speedValue = document.getElementById("speedValue");
const deleteBtn = document.getElementById("deleteBtn");
const importFile = document.getElementById("importFile");

let components = [];
let wires = [];
let currentStates = new Map();
let nextId = 1;
let tickCount = 0;
let selected = null; // { kind: "component" | "wire", id }
let pendingWire = null; // { fromId }
let drag = null;
let simTimer = null;
let saveTimer = null;

function makeId(prefix) {
  const id = prefix + "-" + nextId;
  nextId++;
  return id;
}

function setStatus(text) {
  statusEl.textContent = text;
}

function componentById(id) {
  return components.find(function (c) { return c.id === id; });
}

function snap(value) {
  return Math.round(value / GRID) * GRID;
}

function clampToBoard(component) {
  const def = DEFS[component.type];
  component.x = Math.min(Math.max(12, component.x), Math.max(12, board.clientWidth - def.width - 12));
  component.y = Math.min(Math.max(12, component.y), Math.max(12, board.clientHeight - 76));
}

function pinOffsetY(component, kind, index) {
  const def = DEFS[component.type];
  if (kind === "output") return 32;
  if (def.inputs === 1) return 32;
  return index === 0 ? 20 : 44;
}

function pinPosition(component, kind, index) {
  const def = DEFS[component.type];
  return {
    x: kind === "output" ? component.x + def.width : component.x,
    y: component.y + pinOffsetY(component, kind, index)
  };
}

function wirePathD(from, to) {
  const bend = Math.max(42, Math.abs(to.x - from.x) / 2);
  return "M " + from.x + " " + from.y +
    " C " + (from.x + bend) + " " + from.y +
    ", " + (to.x - bend) + " " + to.y +
    ", " + to.x + " " + to.y;
}

function evaluateGate(type, inputs, component) {
  const a = inputs[0] ? 1 : 0;
  const b = inputs[1] ? 1 : 0;
  switch (type) {
    case "INPUT": return component.value ? 1 : 0;
    case "CLOCK": return currentStates.get(component.id) ? 0 : 1;
    case "LED": return a;
    case "NOT": return a ? 0 : 1;
    case "AND": return a & b;
    case "OR": return a | b;
    case "XOR": return a ^ b;
    case "NAND": return (a & b) ? 0 : 1;
    case "NOR": return (a | b) ? 0 : 1;
    default: return 0;
  }
}

function stepSimulation() {
  const wireByInput = new Map();
  wires.forEach(function (wire) {
    wireByInput.set(wire.toId + ":" + wire.toPin, wire);
  });

  const nextStates = new Map();
  components.forEach(function (component) {
    const def = DEFS[component.type];
    const inputs = [];
    for (let pin = 0; pin < def.inputs; pin++) {
      const wire = wireByInput.get(component.id + ":" + pin);
      inputs.push(wire ? (currentStates.get(wire.fromId) || 0) : 0);
    }
    nextStates.set(component.id, evaluateGate(component.type, inputs, component));
  });

  nextStates.forEach(function (value, id) {
    currentStates.set(id, value);
    const component = componentById(id);
    if (component) component.value = value;
  });

  tickCount++;
  renderStates();
  updateStats();
}

function setPlaying(playing) {
  if (simTimer) {
    clearInterval(simTimer);
    simTimer = null;
  }
  if (playing) {
    const interval = Math.round(1000 / Number(speedRange.value));
    simTimer = setInterval(stepSimulation, interval);
  }
  simStatusEl.textContent = playing ? "Playing" : "Paused";
  playBtn.textContent = playing ? "Playing..." : "Play";
}

playBtn.addEventListener("click", function () { setPlaying(true); });
pauseBtn.addEventListener("click", function () { setPlaying(false); });
stepBtn.addEventListener("click", function () {
  setPlaying(false);
  stepSimulation();
});

speedRange.addEventListener("input", function () {
  speedValue.textContent = speedRange.value + " ticks/sec";
  if (simTimer) setPlaying(true);
});

function serialize() {
  return {
    app: "GateCraft",
    version: 1,
    nextId: nextId,
    tickCount: tickCount,
    components: components.map(function (c) {
      return {
        id: c.id, type: c.type, x: c.x, y: c.y,
        label: c.label, value: currentStates.get(c.id) || 0
      };
    }),
    wires: wires.map(function (w) {
      return { id: w.id, fromId: w.fromId, toId: w.toId, toPin: w.toPin };
    })
  };
}

function autoSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(function () {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(serialize()));
    } catch (error) {
      // Storage may be unavailable; the board still works without it.
    }
  }, 150);
}

function numericSuffix(id) {
  const match = String(id).match(/-(\d+)$/);
  return match ? Number(match[1]) : 0;
}

function applyData(data, message) {
  if (!data || !Array.isArray(data.components) || !Array.isArray(data.wires)) {
    setStatus("That file does not look like a GateCraft circuit.");
    return false;
  }

  components = data.components
    .filter(function (c) { return c && DEFS[c.type] && c.id; })
    .map(function (c) {
      return {
        id: String(c.id),
        type: c.type,
        x: Number(c.x) || 60,
        y: Number(c.y) || 60,
        label: String(c.label || DEFS[c.type].label).slice(0, 28),
        value: c.value ? 1 : 0
      };
    });

  const ids = new Set(components.map(function (c) { return c.id; }));
  const usedInputs = new Set();
  wires = data.wires
    .filter(function (w) {
      if (!w || !ids.has(w.fromId) || !ids.has(w.toId)) return false;
      const target = componentById(w.toId);
      const pin = Number(w.toPin) || 0;
      if (pin < 0 || pin >= DEFS[target.type].inputs) return false;
      const key = w.toId + ":" + pin;
      if (usedInputs.has(key)) return false;
      usedInputs.add(key);
      return true;
    })
    .map(function (w) {
      return { id: String(w.id || makeId("wire")), fromId: w.fromId, toId: w.toId, toPin: Number(w.toPin) || 0 };
    });

  let maxSuffix = 0;
  components.concat(wires).forEach(function (item) {
    maxSuffix = Math.max(maxSuffix, numericSuffix(item.id));
  });
  nextId = Math.max(Number(data.nextId) || 1, maxSuffix + 1);

  currentStates = new Map();
  components.forEach(function (c) {
    clampToBoard(c);
    currentStates.set(c.id, c.value ? 1 : 0);
  });
  tickCount = Number(data.tickCount) || 0;
  selected = null;
  pendingWire = null;
  previewWire.hidden = true;

  renderComponents();
  renderWires(true);
  renderStates();
  updateStats();
  autoSave();
  if (message) setStatus(message);
  return true;
}

function renderComponents() {
  board.querySelectorAll(".component").forEach(function (el) { el.remove(); });

  components.forEach(function (component) {
    const def = DEFS[component.type];
    const el = document.createElement("div");
    el.className = "component";
    el.dataset.id = component.id;
    el.style.left = component.x + "px";
    el.style.top = component.y + "px";
    el.style.width = def.width + "px";

    const typeEl = document.createElement("div");
    typeEl.className = "type";
    typeEl.textContent = component.type === "INPUT" ? "INPUT" : component.type;
    el.appendChild(typeEl);

    if (component.type === "INPUT") {
      const sw = document.createElement("div");
      sw.className = "switch";
      el.appendChild(sw);
    }
    if (component.type === "LED") {
      const bulb = document.createElement("div");
      bulb.className = "led-bulb";
      el.appendChild(bulb);
    }

    const labelEl = document.createElement("div");
    labelEl.className = "label";
    labelEl.textContent = component.label;
    el.appendChild(labelEl);

    const valueEl = document.createElement("div");
    valueEl.className = "value";
    valueEl.textContent = "0";
    el.appendChild(valueEl);

    for (let pin = 0; pin < def.inputs; pin++) {
      const pinEl = document.createElement("button");
      pinEl.type = "button";
      pinEl.className = "pin input-pin";
      pinEl.dataset.componentId = component.id;
      pinEl.dataset.pinKind = "input";
      pinEl.dataset.pinIndex = pin;
      pinEl.style.top = (pinOffsetY(component, "input", pin) - 8) + "px";
      pinEl.title = "Input pin " + (pin + 1);
      el.appendChild(pinEl);
    }
    if (def.outputs > 0) {
      const pinEl = document.createElement("button");
      pinEl.type = "button";
      pinEl.className = "pin output-pin";
      pinEl.dataset.componentId = component.id;
      pinEl.dataset.pinKind = "output";
      pinEl.dataset.pinIndex = 0;
      pinEl.style.top = (pinOffsetY(component, "output", 0) - 8) + "px";
      pinEl.title = "Output pin";
      el.appendChild(pinEl);
    }

    board.appendChild(el);
  });
}

function renderWires(rebuild) {
  if (rebuild) {
    wireGroup.textContent = "";
    wires.forEach(function (wire) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("class", "wire-path");
      path.dataset.id = wire.id;
      wireGroup.appendChild(path);
    });
  }

  wires.forEach(function (wire) {
    const path = wireGroup.querySelector('[data-id="' + wire.id + '"]');
    const fromComponent = componentById(wire.fromId);
    const toComponent = componentById(wire.toId);
    if (!path || !fromComponent || !toComponent) return;
    const from = pinPosition(fromComponent, "output", 0);
    const to = pinPosition(toComponent, "input", wire.toPin);
    path.setAttribute("d", wirePathD(from, to));
    const high = currentStates.get(wire.fromId) ? true : false;
    const isSelected = selected && selected.kind === "wire" && selected.id === wire.id;
    path.setAttribute("class",
      "wire-path" + (high ? " high" : "") + (isSelected ? " selected" : ""));
  });
}

function renderStates() {
  const wireByInput = new Map();
  wires.forEach(function (wire) {
    wireByInput.set(wire.toId + ":" + wire.toPin, wire);
  });

  board.querySelectorAll(".component").forEach(function (el) {
    const component = componentById(el.dataset.id);
    if (!component) return;
    const value = currentStates.get(component.id) || 0;
    el.classList.toggle("high", value === 1);
    el.classList.toggle("selected",
      Boolean(selected && selected.kind === "component" && selected.id === component.id));
    el.querySelector(".value").textContent = value;

    el.querySelectorAll(".pin").forEach(function (pinEl) {
      let high = false;
      if (pinEl.dataset.pinKind === "output") {
        high = value === 1;
      } else {
        const wire = wireByInput.get(component.id + ":" + pinEl.dataset.pinIndex);
        high = wire ? Boolean(currentStates.get(wire.fromId)) : false;
      }
      pinEl.classList.toggle("high", high);
      pinEl.classList.toggle("pending",
        Boolean(pendingWire && pendingWire.fromId === component.id &&
          pinEl.dataset.pinKind === "output"));
    });
  });

  renderWires(false);
}

function updateStats() {
  componentCountEl.textContent = components.length;
  wireCountEl.textContent = wires.length;
  tickCountEl.textContent = tickCount;
}

function addComponent(type) {
  const offset = (components.length % 8) * 36;
  const component = {
    id: makeId("comp"),
    type: type,
    x: snap(180 + offset),
    y: snap(120 + offset),
    label: DEFS[type].label,
    value: 0
  };
  clampToBoard(component);
  components.push(component);
  currentStates.set(component.id, 0);
  selected = { kind: "component", id: component.id };
  renderComponents();
  renderStates();
  updateStats();
  autoSave();
  setStatus(DEFS[type].label + " placed. Drag it into position, then wire its pins.");
}

document.querySelector(".palette").addEventListener("click", function (event) {
  const btn = event.target.closest("[data-add]");
  if (btn) addComponent(btn.dataset.add);
});

function boardPoint(event) {
  const rect = board.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function completeWire(toId, toPin) {
  const fromId = pendingWire.fromId;
  const duplicate = wires.some(function (w) {
    return w.fromId === fromId && w.toId === toId && w.toPin === toPin;
  });
  if (!duplicate) {
    wires = wires.filter(function (w) {
      return !(w.toId === toId && w.toPin === toPin);
    });
    wires.push({ id: makeId("wire"), fromId: fromId, toId: toId, toPin: toPin });
  }
  pendingWire = null;
  previewWire.hidden = true;
  renderWires(true);
  renderStates();
  updateStats();
  autoSave();
  setStatus(duplicate ? "That wire already exists." : "Wire connected. Press Play and watch the signal travel.");
}

board.addEventListener("pointerdown", function (event) {
  const pinEl = event.target.closest(".pin");
  if (pinEl) {
    event.preventDefault();
    const componentId = pinEl.dataset.componentId;
    if (pinEl.dataset.pinKind === "output") {
      pendingWire = { fromId: componentId };
      selected = { kind: "component", id: componentId };
      setStatus("Wire started. Now click an input pin on another component. Press Esc to cancel.");
      renderStates();
    } else if (pendingWire) {
      completeWire(componentId, Number(pinEl.dataset.pinIndex));
    } else {
      setStatus("Start a wire from an output pin on the right side of a component.");
    }
    return;
  }

  const wireEl = event.target.closest(".wire-path");
  if (wireEl) {
    selected = { kind: "wire", id: wireEl.dataset.id };
    setStatus("Wire selected. Press Delete to remove it.");
    renderStates();
    return;
  }

  const componentEl = event.target.closest(".component");
  if (componentEl) {
    const component = componentById(componentEl.dataset.id);
    if (!component) return;
    selected = { kind: "component", id: component.id };
    const point = boardPoint(event);
    drag = {
      id: component.id,
      startX: point.x,
      startY: point.y,
      offsetX: point.x - component.x,
      offsetY: point.y - component.y,
      moved: false
    };
    renderStates();
    return;
  }

  selected = null;
  pendingWire = null;
  previewWire.hidden = true;
  renderStates();
});

board.addEventListener("pointermove", function (event) {
  const point = boardPoint(event);

  if (pendingWire) {
    const fromComponent = componentById(pendingWire.fromId);
    if (fromComponent) {
      const from = pinPosition(fromComponent, "output", 0);
      previewWire.setAttribute("d", wirePathD(from, point));
      previewWire.hidden = false;
    }
  }

  if (!drag) return;
  const component = componentById(drag.id);
  if (!component) return;
  if (Math.hypot(point.x - drag.startX, point.y - drag.startY) > 4) drag.moved = true;
  component.x = snap(point.x - drag.offsetX);
  component.y = snap(point.y - drag.offsetY);
  clampToBoard(component);
  const el = board.querySelector('.component[data-id="' + component.id + '"]');
  if (el) {
    el.style.left = component.x + "px";
    el.style.top = component.y + "px";
  }
  renderWires(false);
});

window.addEventListener("pointerup", function () {
  if (!drag) return;
  const component = componentById(drag.id);
  const wasClick = !drag.moved;
  drag = null;
  if (!component) return;
  if (wasClick && component.type === "INPUT") {
    component.value = component.value ? 0 : 1;
    currentStates.set(component.id, component.value);
    setStatus(component.label + " is now " + component.value + ".");
    renderStates();
  }
  autoSave();
});

board.addEventListener("dblclick", function (event) {
  const componentEl = event.target.closest(".component");
  if (!componentEl) return;
  const component = componentById(componentEl.dataset.id);
  if (!component) return;
  const name = window.prompt("Component label:", component.label);
  if (name !== null && name.trim()) {
    component.label = name.trim().slice(0, 28);
    renderComponents();
    renderStates();
    autoSave();
  }
});

function deleteSelected() {
  if (!selected) {
    setStatus("Select a component or wire first, then delete it.");
    return;
  }

  if (selected.kind === "wire") {
    wires = wires.filter(function (w) { return w.id !== selected.id; });
    setStatus("Wire deleted.");
  } else {
    const id = selected.id;
    const component = componentById(id);
    const attached = wires.filter(function (w) {
      return w.fromId === id || w.toId === id;
    }).length;
    wires = wires.filter(function (w) {
      return w.fromId !== id && w.toId !== id;
    });
    components = components.filter(function (c) { return c.id !== id; });
    currentStates.delete(id);
    if (pendingWire && pendingWire.fromId === id) {
      pendingWire = null;
      previewWire.hidden = true;
    }
    setStatus((component ? component.label : "Component") +
      " deleted with " + attached + " attached wire(s). No dangling references remain.");
  }

  selected = null;
  renderComponents();
  renderWires(true);
  renderStates();
  updateStats();
  autoSave();
}

deleteBtn.addEventListener("click", deleteSelected);

document.addEventListener("keydown", function (event) {
  if (event.key === "Delete" || event.key === "Backspace") {
    if (event.target.tagName !== "INPUT") {
      event.preventDefault();
      deleteSelected();
    }
  }
  if (event.key === "Escape") {
    pendingWire = null;
    previewWire.hidden = true;
    selected = null;
    renderStates();
  }
});

function presetData(name) {
  if (name === "half-adder") {
    return {
      nextId: 100, tickCount: 0,
      components: [
        { id: "comp-1", type: "INPUT", x: 60, y: 132, label: "Input A", value: 1 },
        { id: "comp-2", type: "INPUT", x: 60, y: 324, label: "Input B", value: 0 },
        { id: "comp-3", type: "XOR", x: 348, y: 144, label: "XOR (Sum)", value: 0 },
        { id: "comp-4", type: "AND", x: 348, y: 324, label: "AND (Carry)", value: 0 },
        { id: "comp-5", type: "LED", x: 636, y: 144, label: "SUM", value: 0 },
        { id: "comp-6", type: "LED", x: 636, y: 324, label: "CARRY", value: 0 }
      ],
      wires: [
        { id: "wire-11", fromId: "comp-1", toId: "comp-3", toPin: 0 },
        { id: "wire-12", fromId: "comp-2", toId: "comp-3", toPin: 1 },
        { id: "wire-13", fromId: "comp-1", toId: "comp-4", toPin: 0 },
        { id: "wire-14", fromId: "comp-2", toId: "comp-4", toPin: 1 },
        { id: "wire-15", fromId: "comp-3", toId: "comp-5", toPin: 0 },
        { id: "wire-16", fromId: "comp-4", toId: "comp-6", toPin: 0 }
      ]
    };
  }

  if (name === "sr-latch") {
    return {
      nextId: 100, tickCount: 0,
      components: [
        { id: "comp-1", type: "INPUT", x: 60, y: 132, label: "S (Set)", value: 0 },
        { id: "comp-2", type: "INPUT", x: 60, y: 324, label: "R (Reset)", value: 0 },
        { id: "comp-3", type: "NOR", x: 360, y: 144, label: "NOR -> Q", value: 1 },
        { id: "comp-4", type: "NOR", x: 360, y: 324, label: "NOR -> Qbar", value: 0 },
        { id: "comp-5", type: "LED", x: 660, y: 144, label: "Q", value: 1 },
        { id: "comp-6", type: "LED", x: 660, y: 324, label: "Qbar", value: 0 }
      ],
      wires: [
        { id: "wire-11", fromId: "comp-2", toId: "comp-3", toPin: 0 },
        { id: "wire-12", fromId: "comp-4", toId: "comp-3", toPin: 1 },
        { id: "wire-13", fromId: "comp-1", toId: "comp-4", toPin: 0 },
        { id: "wire-14", fromId: "comp-3", toId: "comp-4", toPin: 1 },
        { id: "wire-15", fromId: "comp-3", toId: "comp-5", toPin: 0 },
        { id: "wire-16", fromId: "comp-4", toId: "comp-6", toPin: 0 }
      ]
    };
  }

  return {
    nextId: 100, tickCount: 0,
    components: [
      { id: "comp-1", type: "NOT", x: 360, y: 240, label: "NOT Oscillator", value: 0 },
      { id: "comp-2", type: "LED", x: 660, y: 240, label: "Blink", value: 0 }
    ],
    wires: [
      { id: "wire-11", fromId: "comp-1", toId: "comp-1", toPin: 0 },
      { id: "wire-12", fromId: "comp-1", toId: "comp-2", toPin: 0 }
    ]
  };
}

document.getElementById("presetHalfAdder").addEventListener("click", function () {
  applyData(presetData("half-adder"),
    "Half Adder loaded. Toggle Input A and Input B: SUM is XOR, CARRY is AND.");
});
document.getElementById("presetSrLatch").addEventListener("click", function () {
  applyData(presetData("sr-latch"),
    "SR-Latch loaded with Q = 1. Pulse R to reset it, then S to set it again. It remembers its state.");
});
document.getElementById("presetOscillator").addEventListener("click", function () {
  applyData(presetData("oscillator"),
    "Oscillator loaded. The NOT gate feeds itself, so it flips every tick without recursion.");
});

document.getElementById("exportBtn").addEventListener("click", function () {
  const blob = new Blob([JSON.stringify(serialize(), null, 2)],
    { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "gatecraft-circuit.json";
  link.click();
  URL.revokeObjectURL(url);
  setStatus("Circuit exported as gatecraft-circuit.json.");
});

document.getElementById("importBtn").addEventListener("click", function () {
  importFile.click();
});

importFile.addEventListener("change", function () {
  const file = importFile.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function () {
    try {
      const data = JSON.parse(String(reader.result));
      applyData(data, "Circuit imported from " + file.name + ". New components will get fresh IDs.");
    } catch (error) {
      setStatus("Import failed: that file is not valid JSON.");
    }
    importFile.value = "";
  };
  reader.readAsText(file);
});

document.getElementById("clearBtn").addEventListener("click", function () {
  applyData({ nextId: nextId, tickCount: 0, components: [], wires: [] },
    "Board cleared. Add components from the palette to start a new circuit.");
});

window.addEventListener("resize", function () {
  components.forEach(clampToBoard);
  renderComponents();
  renderWires(false);
  renderStates();
});

function init() {
  let loaded = false;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) loaded = applyData(JSON.parse(saved),
      "Your auto-saved circuit was restored from this browser.");
  } catch (error) {
    loaded = false;
  }
  if (!loaded) {
    applyData(presetData("half-adder"),
      "Half Adder loaded. Toggle Input A and Input B and watch SUM and CARRY.");
  }
  setPlaying(true);
}

init();