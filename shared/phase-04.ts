export type ImageHue = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink'
export type ImageAttributes = { hue?: ImageHue; itemType?: string }
export type MatchMode = 'text-to-image' | 'image-to-image' | 'combined'

export type SuggestedItem = {
  slug: string
  name: string
  evidence: string[]
}

export type MatchStatus = {
  state: 'pending' | 'ready' | 'unavailable'
  mode: 'semantic-review' | 'photo-review' | 'text-only' | 'none'
  items: SuggestedItem[]
}

export type MatchInspection = {
  lost: { name: string | null; photo: string | null }
  found: { name: string; photo: string | null }
  evidence: string[]
  differences: string[]
}
