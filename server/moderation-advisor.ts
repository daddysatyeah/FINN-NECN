import { modelId } from './matching/model-assets.ts'
import { openModel } from './matching/model.ts'
import { cosine, validSignals } from './matching/rank.ts'

const screenshotPrompts = [
  'a screenshot of a computer monitor with a web page and toolbars',
  'a screenshot of a phone app with menus icons and text',
]
const comparisonPrompts = [
  'a photo of a small physical object on a desk',
  'a photo of a pen pencil calculator or notebook',
  'a photo of keys a bag or a bottle',
  'a photograph taken in a room',
]

export type ImageCue = 'possible_screenshot' | 'no_cue'

export async function openModerationAdvisor(directory?: URL) {
  const model = await openModel(directory)
  try {
    if (model.id !== modelId) throw new Error('Unexpected moderation model.')
    const prompts: number[][] = []
    for (const text of [...screenshotPrompts, ...comparisonPrompts]) {
      const vector = await model.text(text)
      if (!validSignals({ text: vector, attributes: {} })) throw new Error('Invalid moderation text embedding.')
      prompts.push(vector)
    }
    return {
      async advise(bytes: Uint8Array): Promise<ImageCue> {
        const { vector } = await model.image(bytes)
        if (!validSignals({ image: vector, attributes: {} })) throw new Error('Invalid moderation image embedding.')
        const scores = prompts.map((text) => cosine(vector, text))
        const screenshot = Math.max(...scores.slice(0, screenshotPrompts.length))
        const other = Math.max(...scores.slice(screenshotPrompts.length))
        return screenshot >= .04 && screenshot - other >= .02 ? 'possible_screenshot' : 'no_cue'
      },
      close: () => model.close(),
    }
  } catch (error) {
    await model.close()
    throw error
  }
}
