import { graduationArtwork, graduationAvatars } from '../../shared/graduation-avatars'
import type { GraduationAvatar } from '../../shared/graduation-avatars'
import './avatar-choices.css'

export function AvatarChoices({ selection, onChange, disabled = false }: {
  selection: GraduationAvatar | null; onChange: (value: GraduationAvatar) => void; disabled?: boolean
}) {
  return <fieldset className="graduation-choices" aria-label="Choose your avatar" disabled={disabled}>
    <legend>Avatar <small>Optional</small></legend>
    <div className="graduation-options">
      {graduationAvatars.map(({ id, label }) => <label key={id} className="graduation-choice">
        <input type="radio" name="avatar" value={id} checked={selection === id} onChange={() => onChange(id)} />
        <img src={graduationArtwork(id)} width="160" height="160" alt="" decoding="async" />
        <span>{label}</span>
      </label>)}
    </div>
  </fieldset>
}
