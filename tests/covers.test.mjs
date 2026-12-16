import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chooseCovers,
  coverPixels,
  coverURL,
  dimensions,
  measureCover,
} from "../covers.ts";

function jpg(width, height) {
  const head = Buffer.alloc(40);
  head.set([255, 216, 255, 224, 0, 16], 0);
  head.set([255, 194, 0, 17, 8], 20);
  head.writeUInt16BE(height, 25);
  head.writeUInt16BE(width, 27);
  return head;
}

test("original JPEG and PNG dimensions can be read from a short header", () => {
  const data = jpg(2500, 2400);
  assert.deepEqual(dimensions(data), [2500, 2400]);
  for (let n = 0; n < 30; n++)
    assert.equal(dimensions(data.subarray(0, n)), undefined);
  const png = Buffer.alloc(30);
  png.writeUInt32BE(0x89504e47);
  png.writeUInt32BE(1500, 16);
  png.writeUInt32BE(980, 20);
  assert.deepEqual(dimensions(png), [1500, 980]);
  assert.equal(
    coverURL("http://p3.music.126.net/art.jpg?param=50y50"),
    "https://p3.music.126.net/art.jpg",
  );
  assert.equal(coverURL("data:,"), undefined);
  assert.equal(coverURL("https://example.org/art.jpg"), undefined);
});

test("size probes request at most 4 KiB and skip servers ignoring ranges", async (t) => {
  const bytes = jpg(2000, 2000);
  const signal = new AbortController().signal;
  let status = 206;
  const url = "https://p1.music.126.net/cover.jpg";
  t.mock.method(globalThis, "fetch", async (input, init) => {
    assert.equal(input, url);
    assert.equal(init.headers.Range, "bytes=0-4095");
    assert.equal(init.credentials, "omit");
    assert.equal(init.signal, signal);
    return new Response(
      new ReadableStream({
        start(stream) {
          stream.enqueue(bytes.subarray(0, 14));
          stream.enqueue(bytes.subarray(14));
          stream.close();
        },
      }),
      { status },
    );
  });
  assert.deepEqual(await measureCover(url, signal), [2000, 2000]);
  status = 200;
  assert.equal(await measureCover(url, signal), undefined);
});

test("the wall prefers a sharp square hero without mutating playback or promoting panoramas", () => {
  const items = Array.from({ length: 8 }, (_, id) => ({ id }));
  const sizes = [
    [360, 360],
    [2020, 1300],
    [1080, 1080],
    [2400, 2400],
    [1400, 1400],
    [1600, 1600],
    [512, 512],
    [1200, 1200],
  ];
  assert.deepEqual(
    chooseCovers(items, (t) => sizes[t.id]).map((t) => t.id),
    [3, 2, 4, 5, 7],
  );
  assert.deepEqual(
    items.map((t) => t.id),
    [0, 1, 2, 3, 4, 5, 6, 7],
  );
  assert.deepEqual(
    chooseCovers(items, () => undefined),
    items.slice(0, 5),
  );
  assert.deepEqual(
    chooseCovers(items.slice(0, 3), (t) => sizes[t.id]),
    items.slice(0, 3),
  );
  assert.equal(coverPixels(560, 2, true), 1600);
  assert.equal(coverPixels(256, 2, false), 640);
  assert.equal(coverPixels(820, 3, true), 1920);
});
