"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "..", "skins", "Bootstrap", "js", "livestore.js"), "utf8");

function liveStore() {
    let context = {console: console, window: {}, LiveCore: {}};
    vm.createContext(context);
    vm.runInContext(source + "\nthis.LiveStore = LiveStore;", context);
    let events = [];
    context.LiveStore.subscribe(function (event) { events.push(event); });
    return {store: context.LiveStore, events: events};
}

test("hold merges loads into one load event at the final release", () => {
    let {store, events} = liveStore();
    store.hold();
    store.hold();
    store.load(null);
    store.load(null);
    store.release();
    assert.strictEqual(events.length, 0);
    assert.strictEqual(store.held(), true);
    store.release();
    assert.strictEqual(store.held(), false);
    assert.deepStrictEqual(events.map((e) => e.type), ["load"]);
});

test("release without held events sends one values event", () => {
    let {store, events} = liveStore();
    store.hold();
    store.release();
    store.release();   // unbalanced release is ignored
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].type, "values");
    assert.deepStrictEqual(Array.from(events[0].keys), []);
    assert.strictEqual(events[0].changed, false);
});

test("without hold every load is sent at once", () => {
    let {store, events} = liveStore();
    store.load(null);
    store.load(null);
    assert.deepStrictEqual(events.map((e) => e.type), ["load", "load"]);
});
