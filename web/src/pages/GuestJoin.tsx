import { useParams } from 'react-router-dom'
import { VideoRoom } from '@/pages/MeetingRoom'

// A meeting guest's link (D43): `/join/<token>`, no account. The token unlocks only this
// meeting's video room; everything else in Skedula stays closed.
export default function GuestJoin() {
  const { token = '' } = useParams()
  return (
    <div className="h-dvh">
      <VideoRoom guestToken={token} />
    </div>
  )
}
