import { useState } from 'react'
import { useLocalProfile } from '../../../lib/localProfile'
import UserAvatar from '../../UserAvatar'

const APPROVED = 'Carry out the plan.' // what the server writes down when you press Go ahead
const LONG = { letters: 560, lines: 9 }

const isLong = text => text.length > LONG.letters || text.split('\n').length > LONG.lines

/** What you asked for. A long request is folded, so that the answer stays in reach. */
export default function Asked({ step }) {
  const profile = useLocalProfile()
  const [all, setAll] = useState(false)
  if (step.text === APPROVED) return <p className="thread-note thread-approved">You approved the plan</p>
  const long = isLong(step.text)
  return <div className="thread-asked">
    <div className="chat-message is-question">
      <p data-folded={(long && !all) || undefined}>{step.text}</p>
      {long && <button type="button" aria-expanded={all} onClick={() => setAll(value => !value)}>{all ? 'Show less' : 'Show all of it'}</button>}
    </div>
    <UserAvatar profile={profile} className="thread-you" />
  </div>
}
