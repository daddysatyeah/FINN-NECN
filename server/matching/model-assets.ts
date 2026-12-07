export const modelName = 'Xenova/siglip-base-patch16-224'
export const modelRevision = '4649052661e53c7000355844105f8a1792088239'
export const modelId = 'siglip-base-224-q8@4649052'
export const featureVersion = `${modelId}/local-structure-v1`
export const modelFiles = [
  { path: 'tokenizer.json', size: 2398744, digest: 'b6feda4c1249e1ddccc9405e39ebe1ca4c1e091d', type: 'git-blob' },
  { path: 'tokenizer_config.json', size: 739, digest: '7b1371590af4b895fe6446d8eb16b60e0919e93d', type: 'git-blob' },
  { path: 'onnx/text_model_quantized.onnx', size: 111475220, digest: 'ad0329b1f35acc66d8953ff2559ce358da8eb0a7011794cf951523d63a4dbce2', type: 'sha256' },
  { path: 'onnx/vision_model_quantized.onnx', size: 99499129, digest: 'ef14a954f3d57e1806666432bd9785004c1dc27100aa260eee0cb0f10a5de058', type: 'sha256' },
] as const
export const modelDirectory = new URL('../../.cache/finn-siglip/', import.meta.url)
