let modelPromise;

async function loadModel() {
  const response = await fetch('/model/model.json', { method: 'HEAD' });
  if (!response.ok) throw new Error('Local detector weights are missing.');
  importScripts('/vendor/tf.min.js', '/vendor/coco-ssd.min.js');
  await self.tf.setBackend('cpu');
  await self.tf.ready();
  return self.cocoSsd.load({ base: 'lite_mobilenet_v2', modelUrl: `${self.location.origin}/model/model.json` });
}

self.onmessage = async ({ data }) => {
  try {
    const model = await (modelPromise ??= loadModel());
    const detect = async photo => {
      const { width, height } = photo;
      const tensor = self.tf.browser.fromPixels(photo, 3);
      try {
        return (await model.detect(tensor, 30, data.threshold))
          .filter(item => data.classes.includes(item.class))
          .map(item => ({ class: item.class, score: Number(item.score.toFixed(4)),
            box: { x: item.bbox[0] / width, y: item.bbox[1] / height, width: item.bbox[2] / width, height: item.bbox[3] / height } }));
      } finally { tensor.dispose(); }
    };
    self.postMessage({ model: 'COCO-SSD Lite MobileNet V2', runtime: `TensorFlow.js ${self.tf.version.tfjs} CPU`,
      threshold: data.threshold, reference: await detect(data.reference), draft: await detect(data.draft) });
  } catch (error) { self.postMessage({ error: error.message || 'Local detector failed.' }); }
};
