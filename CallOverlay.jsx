import { useEffect, useRef, useState } from 'react'
import {
  Camera, CameraOff, Check, Expand, LockKeyhole, Mic, MicOff,
  Phone, PhoneOff, PictureInPicture2, RotateCcw, ShieldCheck, Signal,
} from 'lucide-react'

const ringtoneUrl = import.meta.env.VITE_CALL_RINGTONE_URL || ''

function useRingtone(enabled) {
  useEffect(() => {
    if (!enabled) return undefined
    let audio
    let context
    let interval
    if (ringtoneUrl) {
      audio = new Audio(ringtoneUrl)
      audio.loop = true
      void audio.play().catch(() => {})
    } else if (typeof AudioContext !== 'undefined') {
      try {
        context = new AudioContext()
        const ring = () => {
          if (context.state === 'suspended') void context.resume().catch(() => {})
          const oscillator = context.createOscillator()
          const gain = context.createGain()
          oscillator.type = 'sine'
          oscillator.frequency.value = 740
          gain.gain.setValueAtTime(0.0001, context.currentTime)
          gain.gain.exponentialRampToValueAtTime(0.08, context.currentTime + 0.04)
          gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.42)
          oscillator.connect(gain)
          gain.connect(context.destination)
          oscillator.start()
          oscillator.stop(context.currentTime + 0.44)
        }
        ring()
        interval = window.setInterval(ring, 1700)
      } catch {
        context = null
      }
    }
    return () => {
      if (audio) {
        audio.pause()
        audio.currentTime = 0
      }
      if (interval) window.clearInterval(interval)
      if (context && context.state !== 'closed') void context.close()
    }
  }, [enabled])
}

function peerName(peer) {
  return peer?.full_name || peer?.username || 'Pingr contact'
}

function CallAvatar({ peer, className = '' }) {
  return <span className={`call-avatar ${className}`}>
    {peer?.avatar_url
      ? <img src={peer.avatar_url} alt="" />
      : (peerName(peer).charAt(0).toUpperCase())}
  </span>
}

function statusLabel(call) {
  if (call.status === 'calling') return 'Calling…'
  if (call.status === 'ringing') return call.direction === 'incoming' ? 'Incoming call' : 'Ringing…'
  if (call.status === 'connecting') return 'Connecting securely…'
  if (call.status === 'reconnecting') return 'Reconnecting…'
  if (call.status === 'connected') return 'Connected'
  return 'Call'
}

export default function CallOverlay({
  call,
  quality,
  onAccept,
  onDecline,
  onEnd,
  onToggleMicrophone,
  onToggleCamera,
  onSwitchCamera,
  onConfirmSafetyCode,
}) {
  const remoteVideoRef = useRef(null)
  const localVideoRef = useRef(null)
  const remoteAudioRef = useRef(null)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [audioOutputs, setAudioOutputs] = useState([])
  const [fullscreen, setFullscreen] = useState(false)
  const [controlError, setControlError] = useState('')
  const callSurfaceRef = useRef(null)

  useRingtone(call?.direction === 'incoming' && call.status === 'ringing')

  useEffect(() => {
    if (!call) return undefined
    const remoteVideo = remoteVideoRef.current
    const localVideo = localVideoRef.current
    const remoteAudio = remoteAudioRef.current
    if (remoteVideo) {
      remoteVideo.srcObject = call.remoteStream || null
      remoteVideo.muted = true
    }
    if (localVideo) localVideo.srcObject = call.localStream || null
    if (remoteAudio) remoteAudio.srcObject = call.remoteStream || null
    return () => {
      if (remoteVideo) remoteVideo.srcObject = null
      if (localVideo) localVideo.srcObject = null
      if (remoteAudio) remoteAudio.srcObject = null
    }
  }, [call?.id, call?.localStream, call?.remoteStream])

  useEffect(() => {
    setElapsedSeconds(0)
    if (!call?.connectedAt) return undefined
    const update = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - call.connectedAt) / 1000)))
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [call?.id, call?.connectedAt])

  useEffect(() => {
    if (!call || !navigator.mediaDevices?.enumerateDevices || !('setSinkId' in HTMLMediaElement.prototype)) return undefined
    let alive = true
    navigator.mediaDevices.enumerateDevices().then((devices) => {
      if (alive) setAudioOutputs(devices.filter((device) => device.kind === 'audiooutput'))
    }).catch((error) => {
      if (alive) setControlError(`Could not list audio outputs: ${error.message}`)
    })
    return () => { alive = false }
  }, [call?.id, call?.status])

  useEffect(() => {
    const updateFullscreen = () => setFullscreen(document.fullscreenElement === callSurfaceRef.current)
    document.addEventListener('fullscreenchange', updateFullscreen)
    return () => document.removeEventListener('fullscreenchange', updateFullscreen)
  }, [])

  async function selectAudioOutput(deviceId) {
    const outputs = [remoteVideoRef.current, remoteAudioRef.current].filter(Boolean)
    try {
      await Promise.all(outputs.map((element) => element.setSinkId(deviceId)))
    } catch (error) {
      setControlError(`Could not select the audio output: ${error.message}`)
    }
  }

  async function toggleFullscreen() {
    if (!callSurfaceRef.current) return
    try {
      if (!document.fullscreenElement) await callSurfaceRef.current.requestFullscreen()
      else await document.exitFullscreen()
    } catch (error) {
      setControlError(`Full-screen mode is unavailable: ${error.message}`)
    }
  }

  async function openPictureInPicture() {
    const video = remoteVideoRef.current
    if (!video || !document.pictureInPictureEnabled || !video.requestPictureInPicture) return
    try {
      await video.requestPictureInPicture()
    } catch (error) {
      setControlError(`Picture-in-picture is unavailable: ${error.message}`)
    }
  }

  if (!call) return null
  const peer = peerName(call.peer)
  const incoming = call.direction === 'incoming' && call.status === 'ringing'
  const videoCall = call.kind === 'video'
  const hasRemoteVideo = Boolean(call.remoteStream?.getVideoTracks().some((track) => track.readyState === 'live' && track.enabled))
  const hasLocalVideo = Boolean(call.localStream?.getVideoTracks().some((track) => track.readyState === 'live' && track.enabled))
  const qualityLabel = quality === 'good' ? 'Good' : quality === 'fair' ? 'Fair' : quality === 'poor' ? 'Poor' : 'Checking'

  return (
    <div className={`call-overlay ${incoming ? 'call-overlay-incoming' : ''}`}>
      <section
        className={`call-surface ${incoming ? 'call-surface-incoming' : ''} ${videoCall ? 'call-surface-video' : 'call-surface-audio'}`}
        role="dialog"
        aria-modal="true"
        aria-label={`${videoCall ? 'Video' : 'Audio'} call with ${peer}`}
        ref={callSurfaceRef}
      >
        {videoCall && !incoming && <>
          <video ref={remoteVideoRef} className={`call-remote-video ${hasRemoteVideo ? '' : 'call-video-hidden'}`} autoPlay playsInline />
          {!hasRemoteVideo && <div className="call-video-placeholder"><CallAvatar peer={call.peer} /></div>}
          <video ref={localVideoRef} className={`call-local-video ${hasLocalVideo ? '' : 'call-video-hidden'}`} autoPlay playsInline muted />
          <div className="call-video-topbar">
            <span className="call-video-peer">{peer}</span>
            <span className={`call-quality call-quality-${quality}`} title={`Connection quality: ${qualityLabel}`}><Signal size={15} />{qualityLabel}</span>
          </div>
          {'requestFullscreen' in HTMLElement.prototype && <button type="button" className="call-expand-button" onClick={toggleFullscreen} title={fullscreen ? 'Exit full screen' : 'Full screen'}><Expand size={18} /></button>}
          {hasRemoteVideo && document.pictureInPictureEnabled && 'requestPictureInPicture' in HTMLVideoElement.prototype && <button type="button" className="call-pip-button" onClick={openPictureInPicture} title="Picture in picture"><PictureInPicture2 size={18} /></button>}
        </>}
        <audio ref={remoteAudioRef} autoPlay />

        {incoming
          ? <div className="call-incoming-content">
            <span className="call-incoming-kicker"><span className="call-ringing-dot" /> Incoming {videoCall ? 'video' : 'audio'} call</span>
            <CallAvatar peer={call.peer} className="call-avatar-ringing" />
            <h2>{peer}</h2>
            <p>@{call.peer?.username || 'Pingr contact'}</p>
            <div className="call-incoming-actions">
              <button type="button" className="call-control call-control-reject" onClick={onDecline} aria-label="Reject call"><PhoneOff size={21} /><span>Decline</span></button>
              <button type="button" className="call-control call-control-accept" onClick={onAccept} aria-label={`Accept ${videoCall ? 'video' : 'audio'} call`}><Phone size={21} /><span>Accept</span></button>
            </div>
          </div>
          : <div className={`call-panel ${videoCall ? 'call-panel-video' : ''}`}>
            {!videoCall && <CallAvatar peer={call.peer} className="call-avatar-audio" />}
            <h2>{peer}</h2>
            <p className="call-status-line" role="status">{statusLabel(call)}{call.status === 'connected' ? ` · ${Math.floor(elapsedSeconds / 60).toString().padStart(2, '0')}:${(elapsedSeconds % 60).toString().padStart(2, '0')}` : ''}</p>
            {call.error && <p className="call-error" role="alert">{call.error}</p>}
            {controlError && <p className="call-error" role="alert">{controlError}</p>}
            {call.status === 'connected' && call.safetyCode && <div className="call-safety-card">
              <div><LockKeyhole size={15} /><strong>DTLS-SRTP encrypted</strong></div>
              <p>Compare this safety code with {peer} using a separate trusted channel. The signaling service can see temporary SDP and ICE data.</p>
              <code aria-label={`Safety code ${call.safetyCode}`}>{call.safetyCode}</code>
              <button type="button" className={`call-verify-button ${call.safetyVerified ? 'call-verify-confirmed' : ''}`} onClick={onConfirmSafetyCode} disabled={call.safetyVerified}>
                {call.safetyVerified ? <><Check size={14} /> Code compared on this device</> : <><ShieldCheck size={14} /> I compared the code</>}
              </button>
              {call.safetyVerified && <small>This device recorded your confirmation only. It does not prove that the other person verified the code.</small>}
            </div>}
            {(call.status !== 'connected' || !call.safetyCode) && <p className="call-encryption-note"><LockKeyhole size={14} /> Media uses WebRTC DTLS-SRTP encryption.</p>}
            {audioOutputs.length > 1 && <label className="call-audio-output">Audio output
              <select onChange={(event) => void selectAudioOutput(event.target.value)} defaultValue="">
                <option value="" disabled>Choose speaker</option>
                {audioOutputs.map((output, index) => <option key={output.deviceId || index} value={output.deviceId}>{output.label || `Speaker ${index + 1}`}</option>)}
              </select>
            </label>}
            <div className="call-controls">
              {!incoming && <>
                <button type="button" className={`call-control ${call.localAudioEnabled ? '' : 'call-control-muted'}`} onClick={onToggleMicrophone} disabled={!call.localStream} aria-label={call.localAudioEnabled ? 'Mute microphone' : 'Unmute microphone'} title={call.localAudioEnabled ? 'Mute microphone' : 'Unmute microphone'}>
                  {call.localAudioEnabled ? <Mic size={20} /> : <MicOff size={20} />}<span>{call.localAudioEnabled ? 'Mute' : 'Unmute'}</span>
                </button>
                {videoCall && <>
                  <button type="button" className={`call-control ${call.localVideoEnabled ? '' : 'call-control-muted'}`} onClick={onToggleCamera} disabled={!call.localStream} aria-label={call.localVideoEnabled ? 'Turn camera off' : 'Turn camera on'} title={call.localVideoEnabled ? 'Turn camera off' : 'Turn camera on'}>
                    {call.localVideoEnabled ? <Camera size={20} /> : <CameraOff size={20} />}<span>Camera</span>
                  </button>
                  <button type="button" className="call-control" onClick={onSwitchCamera} disabled={!call.localStream} aria-label="Switch camera" title="Switch front or rear camera"><RotateCcw size={20} /><span>Switch</span></button>
                </>}
              </>}
              <button type="button" className="call-control call-control-end" onClick={incoming ? onDecline : onEnd} aria-label={incoming ? 'Reject call' : 'End call'}>
                {incoming ? <PhoneOff size={21} /> : <PhoneOff size={21} />}<span>{incoming ? 'Decline' : 'End'}</span>
              </button>
            </div>
          </div>}
      </section>
    </div>
  )
}
