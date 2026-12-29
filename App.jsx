import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive, ArchiveRestore, ArrowLeft, ArrowUpRight, Bell, Check, CheckCheck, Clock3,
  CircleAlert, CircleHelp, Copy, File, FileText, Flag, Forward, Image, ImagePlus, Info, LogOut, Menu, MessageCircle,
  MoreHorizontal, MoreVertical, Mic, Paperclip, Phone, Pin, PinOff, Plus, RefreshCw, RotateCw, Search, Send, Settings,
  ShieldCheck, Smile, Square, Trash2, UserRound, Users, Video, X,
} from 'lucide-react'
import { createClient } from '@supabase/supabase-js'
import { getApp, getApps, initializeApp } from 'firebase/app'
import { deleteToken, getMessaging, getToken, isSupported } from 'firebase/messaging'
import CallOverlay from './calling/CallOverlay.jsx'
import { useCalling } from './calling/useCalling.js'
import pingrIcon from './assets/pingr-icon.png'
import pingrWordmark from './assets/pingr-wordmark.png'
import './calling/calling.css'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
const supabase = supabaseUrl && supabaseKey ? createClient(supabaseUrl, supabaseKey) : null
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}
const firebaseVapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY
const firebaseConfigured = Object.values(firebaseConfig).every(Boolean) && Boolean(firebaseVapidKey)
const DEFAULT_NOTIFICATION_PREFERENCES = {
  in_app_enabled: true,
  browser_push_enabled: false,
  sound_enabled: false,
  message_notifications_enabled: true,
  group_notifications_enabled: true,
  show_preview: true,
  dnd_enabled: false,
  dnd_until: null,
  muted_conversation_ids: [],
}
const EMOJIS = ['😀', '😂', '🥰', '😍', '😊', '😎', '🥳', '😭', '👍', '❤️', '🔥', '🎉', '🙏', '✨', '👋', '🤔']
const MESSAGE_REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '🙏', '👍', '🔥']
const MESSAGE_SELECT = '*, profiles:sender_id(id, username, full_name, avatar_url), message_reactions(id, user_id, emoji), message_receipts(user_id, delivered_at, read_at), reply_message:messages!messages_reply_to_fkey(id, content, sender_id, profiles:sender_id(full_name, username)), my_deletion:message_deletions(message_id)'
const GROUP_IMAGE_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const MESSAGE_PAGE_SIZE = 50
const NOTIFICATION_PAGE_SIZE = 25
const AVATAR_MIN_SIZE = 640
const AVATAR_MAX_SIZE = 1080
const CROP_VIEW_SIZE = 280

function getImageDimensions(file) {
  return new Promise((resolve, reject) => {
    const imageUrl = URL.createObjectURL(file)
    const image = new window.Image()
    image.onload = () => {
      URL.revokeObjectURL(imageUrl)
      resolve({ width: image.naturalWidth, height: image.naturalHeight })
    }
    image.onerror = () => {
      URL.revokeObjectURL(imageUrl)
      reject(new Error('Could not read this image. Choose a valid JPG, PNG, or WebP file.'))
    }
    image.src = imageUrl
  })
}

function validateAvatarImage(file, notify) {
  if (!GROUP_IMAGE_EXTENSIONS[file.type] || file.size > 5 * 1024 * 1024) {
    notify('Choose a JPG, PNG, or WebP image smaller than 5 MB.')
    return false
  }
  return true
}

function getAvatarCropLayout(image, zoom, pan, size) {
  const scale = Math.max(size / image.naturalWidth, size / image.naturalHeight) * zoom
  const width = image.naturalWidth * scale
  const height = image.naturalHeight * scale
  const maxX = Math.max(0, (width - size) / 2)
  const maxY = Math.max(0, (height - size) / 2)
  const offsetX = Math.min(maxX, Math.max(-maxX, pan.x))
  const offsetY = Math.min(maxY, Math.max(-maxY, pan.y))
  return {
    scale,
    width,
    height,
    maxX,
    maxY,
    left: (size - width) / 2 + offsetX,
    top: (size - height) / 2 + offsetY,
  }
}

const PUSH_SYNC_CHANNEL_NAME = 'pingr-push-sync'
const PUSH_SYNC_STORAGE_KEY = 'pingr-push-sync-event'

function isNativeAndroidApp() {
  return typeof window !== 'undefined' && Boolean(window.AnveshanAndroid?.isNativePushSupported?.())
}

function isDesktopApp() {
  return typeof window !== 'undefined' && Boolean(window.anveshanDesktop?.isDesktopApp)
}

function isPushEnvironmentConfigured() {
  return isNativeAndroidApp() || isDesktopApp() || firebaseConfigured
}

function isBrowserPushSupported() {
  if (isNativeAndroidApp() || isDesktopApp()) return true
  return typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    window.isSecureContext
}

function getNotificationPermissionState() {
  if (isNativeAndroidApp()) {
    try {
      return window.AnveshanAndroid.getNotificationPermission() || 'default'
    } catch {
      return 'default'
    }
  }
  if (isDesktopApp()) return 'granted'
  return typeof window !== 'undefined' && 'Notification' in window
    ? Notification.permission
    : 'unsupported'
}

function getPushOptStateKey(userId) {
  return `pingr-push-state-${userId}`
}

function getPushTokenStorageKey(userId) {
  return `pingr-push-token-${userId}`
}

function getStoredPushState(userId) {
  if (!userId) return null
  try {
    return localStorage.getItem(getPushOptStateKey(userId))
  } catch {
    return null
  }
}

function setStoredPushState(userId, state) {
  if (!userId) return
  try {
    if (state) localStorage.setItem(getPushOptStateKey(userId), state)
    else localStorage.removeItem(getPushOptStateKey(userId))
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function getStoredPushToken(userId) {
  if (!userId) return ''
  try {
    return localStorage.getItem(getPushTokenStorageKey(userId)) || ''
  } catch {
    return ''
  }
}

function setStoredPushToken(userId, token) {
  if (!userId) return
  try {
    if (token) localStorage.setItem(getPushTokenStorageKey(userId), token)
    else localStorage.removeItem(getPushTokenStorageKey(userId))
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function broadcastPushSync(detail) {
  const payload = { ...detail, timestamp: Date.now() }
  try {
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(PUSH_SYNC_CHANNEL_NAME)
      channel.postMessage(payload)
      channel.close()
    }
  } catch {
    // Ignore BroadcastChannel errors.
  }
  try {
    localStorage.setItem(PUSH_SYNC_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage errors.
  }
}

async function getEdgeFunctionErrorMessage(error, fallback = 'Request failed.') {
  if (!error) return fallback
  if (error.context && typeof error.context.clone === 'function') {
    try {
      const payload = await error.context.clone().json()
      if (typeof payload?.error === 'string' && payload.error.trim()) return payload.error.trim()
      if (typeof payload?.message === 'string' && payload.message.trim()) return payload.message.trim()
    } catch {
      try {
        const text = await error.context.clone().text()
        if (text.trim()) return text.trim()
      } catch {
        // Ignore parse fallback error.
      }
    }
  }
  return error.message || fallback
}

async function waitForServiceWorkerActive(registration, timeoutMs = 15000) {
  if (!registration) return null
  if (registration.active?.state === 'activated') return registration
  const worker = registration.installing || registration.waiting || registration.active
  if (!worker || worker.state === 'activated') return registration
  await new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      worker.removeEventListener('statechange', onStateChange)
      reject(new Error('Service worker activation timed out. Reload the page and try again.'))
    }, timeoutMs)
    function onStateChange() {
      if (worker.state === 'activated') {
        window.clearTimeout(timer)
        worker.removeEventListener('statechange', onStateChange)
        resolve()
      } else if (worker.state === 'redundant') {
        window.clearTimeout(timer)
        worker.removeEventListener('statechange', onStateChange)
        reject(new Error('Service worker could not be activated.'))
      }
    }
    worker.addEventListener('statechange', onStateChange)
  })
  return registration
}

async function getExistingPushRegistration() {
  if (!('serviceWorker' in navigator)) return null
  const expectedScope = new URL(import.meta.env.BASE_URL, window.location.origin).href
  const direct = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL)
  if (direct) return direct
  const registrations = await navigator.serviceWorker.getRegistrations()
  return registrations.find((item) =>
    item.scope === expectedScope ||
    item.active?.scriptURL?.includes('firebase-messaging-sw.js') ||
    item.installing?.scriptURL?.includes('firebase-messaging-sw.js') ||
    item.waiting?.scriptURL?.includes('firebase-messaging-sw.js')
  ) || null
}

async function getExistingSubscriptionToken(registration) {
  if (!registration || !firebaseConfigured || getNotificationPermissionState() !== 'granted') return ''
  await waitForServiceWorkerActive(registration).catch(() => null)
  if (!registration.active) return ''
  const existingSubscription = await registration.pushManager?.getSubscription().catch(() => null)
  if (!existingSubscription) return ''
  if (!await isSupported()) return ''
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig)
  return await getToken(getMessaging(app), {
    vapidKey: firebaseVapidKey,
    serviceWorkerRegistration: registration,
  }).catch(() => '')
}

async function revokeLocalBrowserPush(registration) {
  if (!registration) return
  await waitForServiceWorkerActive(registration, 5000).catch(() => null)
  const subscription = await registration.pushManager?.getSubscription().catch(() => null)
  if (subscription && firebaseConfigured && getNotificationPermissionState() === 'granted' && await isSupported().catch(() => false)) {
    try {
      const app = getApps().length ? getApp() : initializeApp(firebaseConfig)
      const messaging = getMessaging(app)
      await getToken(messaging, {
        vapidKey: firebaseVapidKey,
        serviceWorkerRegistration: registration,
      }).catch(() => '')
      await deleteToken(messaging)
    } catch {
      // Fallback to unsubscribing PushManager directly below.
    }
  }
  const remainingSubscription = await registration.pushManager?.getSubscription().catch(() => null)
  if (remainingSubscription) await remainingSubscription.unsubscribe().catch(() => false)
}

function getBrowserDeviceName() {
  if (isNativeAndroidApp()) {
    try {
      const name = window.AnveshanAndroid.getPushDeviceName?.()
      if (name) return String(name).slice(0, 80)
    } catch {
      // Fallback below.
    }
    return 'Pingr Android'
  }
  if (isDesktopApp()) return 'Pingr Desktop (Windows)'
  const userAgent = window.navigator.userAgent
  const browser = /Edg\//.test(userAgent) ? 'Edge'
    : /Firefox\//.test(userAgent) ? 'Firefox'
      : /Chrome\//.test(userAgent) ? 'Chrome'
        : /Safari\//.test(userAgent) ? 'Safari'
          : 'Browser'
  const platform = window.navigator.userAgentData?.platform || window.navigator.platform || 'device'
  return `${browser} on ${platform}`.slice(0, 80)
}

async function addSignedAttachmentUrls(rows, onError) {
  return Promise.all(rows.map(async (message) => {
    if (!message.attachment_url) return message
    const { data, error } = await supabase.storage.from('chat-files').createSignedUrl(message.attachment_url, 3600)
    if (error) {
      onError(`Could not load attachment: ${error.message}`)
      return message
    }
    return { ...message, attachment_path: message.attachment_url, attachment_url: data.signedUrl }
  }))
}

function initials(name = '?') {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
}

function formatTime(value) {
  if (!value) return ''
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(value))
}

function formatNotificationTime(value) {
  if (!value) return ''
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function getNotificationTargetUrl(notification) {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  const conversationId = notification.data?.conversation_id
  if (typeof conversationId === 'string') url.searchParams.set('conversation', conversationId)
  else if (notification.type === 'friend_request' || notification.type === 'friend_acceptance') {
    url.searchParams.set('activity', 'people')
  }
  return url.toString()
}

function getNotificationBody(notification, showPreview) {
  if (!showPreview && ['message', 'group_message'].includes(notification.type)) {
    return notification.data?.group ? 'Open Pingr to read your message.' : 'You have a new message.'
  }
  return notification.body || notification.type
}

function formatDuration(seconds) {
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`
}

function getPublicAssetUrl(fileName) {
  return new URL(fileName, new URL(import.meta.env.BASE_URL, window.location.origin)).toString()
}

function BrandMark({ className = '' }) {
  return (
    <span className={`brand-mark ${className}`.trim()}>
      <img src={pingrIcon} alt="" />
    </span>
  )
}

function BrandWordmark({ light = false, className = '' }) {
  return (
    <span className={`brand-wordmark ${light ? 'brand-wordmark-light' : ''} ${className}`.trim()}>
      <img src={pingrWordmark} alt="Pingr" />
    </span>
  )
}

function Avatar({ profile, size = 'normal', online = false, className = '' }) {
  return (
    <span className={`avatar avatar-${size} ${className}`.trim()}>
      {profile?.avatar_url
        ? <img src={profile.avatar_url} alt="" />
        : <span>{initials(profile?.full_name || profile?.username || 'U')}</span>}
      {online && <i className="online-dot" />}
    </span>
  )
}

function AvatarCropModal({ file, title, onCancel, onCrop }) {
  const [image, setImage] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [cropError, setCropError] = useState('')
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [cropping, setCropping] = useState(false)
  const canvasRef = useRef(null)
  const dragRef = useRef(null)

  useEffect(() => {
    setImage(null)
    setLoadError('')
    setCropError('')
    setZoom(1)
    setPan({ x: 0, y: 0 })
    const imageUrl = URL.createObjectURL(file)
    const source = new window.Image()
    source.onload = () => setImage(source)
    source.onerror = () => setLoadError('Could not read this image. Choose a valid JPG, PNG, or WebP file.')
    source.src = imageUrl
    return () => {
      source.onload = null
      source.onerror = null
      URL.revokeObjectURL(imageUrl)
    }
  }, [file])

  const sourceSize = image ? Math.min(image.naturalWidth, image.naturalHeight) : 0
  const maxZoom = image ? Math.min(3, sourceSize / AVATAR_MIN_SIZE) : 1
  const imageIsLargeEnough = sourceSize >= AVATAR_MIN_SIZE

  const drawPreview = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || !image) return
    const size = canvas.getBoundingClientRect().width || CROP_VIEW_SIZE
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(size * pixelRatio)
    canvas.height = Math.round(size * pixelRatio)
    const context = canvas.getContext('2d')
    if (!context) {
      setCropError('Could not prepare the photo preview in this browser.')
      return
    }
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    context.clearRect(0, 0, size, size)
    const layout = getAvatarCropLayout(image, zoom, pan, size)
    context.drawImage(image, layout.left, layout.top, layout.width, layout.height)
  }, [image, pan, zoom])

  useEffect(() => {
    drawPreview()
    window.addEventListener('resize', drawPreview)
    return () => window.removeEventListener('resize', drawPreview)
  }, [drawPreview])

  function startDragging(event) {
    if (!image) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      panX: pan.x,
      panY: pan.y,
    }
  }

  function dragImage(event) {
    const drag = dragRef.current
    if (!image || !drag || drag.pointerId !== event.pointerId) return
    const size = canvasRef.current?.getBoundingClientRect().width || CROP_VIEW_SIZE
    const layout = getAvatarCropLayout(image, zoom, { x: 0, y: 0 }, size)
    setPan({
      x: Math.min(layout.maxX, Math.max(-layout.maxX, drag.panX + event.clientX - drag.startX)),
      y: Math.min(layout.maxY, Math.max(-layout.maxY, drag.panY + event.clientY - drag.startY)),
    })
  }

  async function applyCrop() {
    if (!image || !imageIsLargeEnough || cropping) return
    setCropping(true)
    setCropError('')
    try {
      const size = canvasRef.current?.getBoundingClientRect().width || CROP_VIEW_SIZE
      const layout = getAvatarCropLayout(image, zoom, pan, size)
      const sourceCropSize = size / layout.scale
      const outputSize = Math.min(AVATAR_MAX_SIZE, Math.floor(sourceCropSize + 0.01))
      if (outputSize < AVATAR_MIN_SIZE) throw new Error('Zoom out or choose a larger image to keep the crop at least 640 × 640 pixels.')
      const sourceX = Math.min(image.naturalWidth - sourceCropSize, Math.max(0, -layout.left / layout.scale))
      const sourceY = Math.min(image.naturalHeight - sourceCropSize, Math.max(0, -layout.top / layout.scale))
      const output = document.createElement('canvas')
      output.width = outputSize
      output.height = outputSize
      const context = output.getContext('2d')
      if (!context) throw new Error('Could not crop the photo in this browser.')
      context.drawImage(image, sourceX, sourceY, sourceCropSize, sourceCropSize, 0, 0, outputSize, outputSize)
      const blob = await new Promise((resolve) => output.toBlob(resolve, 'image/webp', 0.92))
      if (!blob) throw new Error('Could not create the cropped photo.')
      if (blob.size > 5 * 1024 * 1024) throw new Error('The cropped photo must be smaller than 5 MB.')
      const extension = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : 'png'
      onCrop(new window.File([blob], `avatar-${Date.now()}.${extension}`, { type: blob.type }))
    } catch (error) {
      setCropError(error.message || 'Could not crop this photo.')
    } finally {
      setCropping(false)
    }
  }

  return <div className="modal-backdrop image-crop-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}>
    <section className="image-crop-modal" role="dialog" aria-modal="true" aria-labelledby="image-crop-title">
      <header className="modal-header">
        <div><span className="eyebrow">PHOTO ADJUSTMENT</span><h2 id="image-crop-title">{title}</h2></div>
        <button type="button" className="icon-button" onClick={onCancel} aria-label="Cancel photo adjustment"><X size={18} /></button>
      </header>
      <p className="image-crop-instructions">Drag the photo inside the circle, then adjust the zoom.</p>
      <div className="image-crop-preview">
        {image
          ? <canvas
            ref={canvasRef}
            className="image-crop-canvas"
            aria-label="Circular photo crop preview. Drag to reposition."
            onPointerDown={startDragging}
            onPointerMove={dragImage}
            onPointerUp={() => { dragRef.current = null }}
            onPointerCancel={() => { dragRef.current = null }}
          />
          : <p role="status">{loadError || 'Loading photo…'}</p>}
      </div>
      {image && !imageIsLargeEnough && <p className="image-crop-error" role="alert">Use an image at least 640 pixels on its shortest side.</p>}
      {image && <label className="image-crop-zoom">
        <span>Zoom</span>
        <input type="range" min="1" max={Math.max(1, maxZoom)} step="0.01" value={Math.min(zoom, maxZoom)} disabled={maxZoom <= 1 || !imageIsLargeEnough} onChange={(event) => setZoom(Number(event.target.value))} />
        <output>{Math.round(zoom * 100)}%</output>
      </label>}
      {cropError && <p className="image-crop-error" role="alert">{cropError}</p>}
      <div className="modal-actions">
        <button type="button" className="subtle-button" onClick={onCancel} disabled={cropping}>Cancel</button>
        <button type="button" className="primary-button" onClick={applyCrop} disabled={!image || !imageIsLargeEnough || cropping}>{cropping ? 'Cropping…' : 'Use this photo'}</button>
      </div>
    </section>
  </div>
}

function GroupAvatar({ conversation, size = 'normal' }) {
  const sizeClass = size === 'head' ? 'group-avatar-head' : size === 'xl' ? 'group-avatar-xl' : ''
  return <span className={`group-avatar ${sizeClass}`}>
    {conversation?.avatar_url
      ? <img src={conversation.avatar_url} alt="" loading="lazy" decoding="async" />
      : <Users size={size === 'xl' ? 25 : size === 'head' ? 18 : 19} />}
  </span>
}

function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState('login')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [form, setForm] = useState({ fullName: '', username: '', email: '', password: '' })
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }))

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if (mode === 'forgot') {
        const { error: requestError } = await supabase.auth.resetPasswordForEmail(form.email, {
          redirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).toString(),
        })
        if (requestError) throw requestError
        setMessage('Password reset instructions are on their way to your email.')
      } else if (mode === 'register') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: form.email.trim(),
          password: form.password,
          options: { data: {
            full_name: form.fullName.trim(),
            username: form.username.trim().replace(/^@/, '').toLowerCase(),
          }, emailRedirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).toString() },
        })
        if (signUpError) throw signUpError
        if (data.session) {
          const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
          if (signOutError) throw signOutError
        }
        setForm((current) => ({ ...current, password: '' }))
        setMode('login')
        setMessage(data.session
          ? 'Your account was created successfully. Sign in to continue.'
          : 'Your account was created. Verify your email, then sign in to continue.')
      } else {
        const identifier = form.email.trim()
        const { data, error: loginError } = identifier.includes('@')
          ? await supabase.auth.signInWithPassword({ email: identifier, password: form.password })
          : await supabase.functions.invoke('username-login', { body: { username: identifier.replace(/^@/, '').toLowerCase(), password: form.password } })
        if (loginError) throw loginError
        if (identifier.includes('@')) onAuthenticated(data.session)
        else if (data?.session?.access_token && data?.session?.refresh_token) onAuthenticated((await supabase.auth.setSession(data.session)).data.session)
        else throw new Error(data?.error || 'Invalid username or password.')
      }
    } catch (requestError) {
      setError(requestError.message || 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  async function signInWithGoogle() {
    setBusy(true)
    setError('')
    try {
      const isMobileApp = Boolean(window.Capacitor?.isNativePlatform?.())
      const redirectTo = isMobileApp
        ? 'anveshan://auth/callback'
        : new URL(import.meta.env.BASE_URL, window.location.origin).toString()

      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo },
      })
      if (oauthError) throw oauthError
    } catch (oauthError) {
      setError(oauthError.message || 'Google sign-in is unavailable. Please try again.')
      setBusy(false)
    }
  }

  const heading = mode === 'register' ? 'Create your account' : mode === 'forgot' ? 'Reset your password' : 'Welcome back'
  return (
    <main className="auth-page">
      <div className="auth-art">
        <div className="brand brand-light"><BrandWordmark light /></div>
        <div className="art-copy">
          <div className="art-bubble bubble-one">The best conversations happen here. <span>✨</span></div>
          <div className="art-bubble bubble-two">Hey! Are we still on for coffee? <span>10:42</span></div>
          <div className="art-bubble bubble-three">Absolutely! ☕</div>
          <span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" />
          <h1>Closer, even<br />when you're apart.</h1>
          <p>Good conversations make every day a little brighter.</p>
        </div>
        <span className="auth-footnote">A little more human, a little more connected.</span>
      </div>
      <section className="auth-panel">
        <div className="auth-card">
          <div className="auth-card-brand"><BrandMark /><span>Pingr</span></div>
          <span className="eyebrow">{mode === 'register' ? 'GET STARTED' : mode === 'forgot' ? 'ACCOUNT RECOVERY' : 'YOUR PEOPLE ARE HERE'}</span>
          <h2>{heading}</h2>
          <p className="muted">{mode === 'register' ? 'Join Pingr and make room for more meaningful conversations.' : mode === 'forgot' ? 'We’ll send you a link to get back into your account.' : 'Sign in to pick up right where you left off.'}</p>
          {error && <div className="alert alert-error">{error}</div>}
          {message && <div className="alert alert-success">{message}</div>}
          <form onSubmit={submit} className="auth-form">
            {mode === 'register' && <>
              <label>Full name<input required autoComplete="name" value={form.fullName} onChange={update('fullName')} placeholder="Your name" maxLength="80" /></label>
              <label>Username<div className="input-prefix"><span>@</span><input required autoComplete="username" value={form.username} onChange={update('username')} placeholder="yourname" pattern="[A-Za-z0-9_]{3,24}" title="3–24 letters, numbers, or underscores" maxLength="24" /></div></label>
            </>}
            <label>{mode === 'login' ? 'Email or username' : 'Email address'}<input required type={mode === 'login' ? 'text' : 'email'} autoComplete="email" value={form.email} onChange={update('email')} placeholder={mode === 'login' ? 'you@example.com or @username' : 'you@example.com'} /></label>
            {mode !== 'forgot' && <label>Password<input required type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={form.password} onChange={update('password')} placeholder="At least 8 characters" minLength="8" /></label>}
            {mode === 'login' && <button className="text-button forgot-link" type="button" onClick={() => { setMode('forgot'); setError(''); setMessage('') }}>Forgot password?</button>}
            <button className="primary-button auth-submit" disabled={busy}>{busy ? <span className="spinner" /> : mode === 'forgot' ? 'Send reset link' : mode === 'register' ? 'Create account' : 'Sign in'} {!busy && <ArrowUpRight size={17} />}</button>
          </form>
          {mode === 'login' && <div className="auth-alternative">
            <span>or</span>
            <button type="button" className="google-signin-button" disabled={busy} onClick={signInWithGoogle}><b>G</b>Continue with Google</button>
          </div>}
          <p className="auth-switch">{mode === 'forgot' ? 'Remember your password?' : mode === 'register' ? 'Already have an account?' : 'New to Pingr?'} <button className="text-button" onClick={() => { setMode(mode === 'register' || mode === 'forgot' ? 'login' : 'register'); setError(''); setMessage('') }}>{mode === 'register' || mode === 'forgot' ? 'Sign in' : 'Create an account'}</button></p>
          {mode !== 'register' && mode !== 'forgot' && <div className="auth-security"><Info size={14} /> Your chats are private and secured with Supabase Auth.</div>}
        </div>
      </section>
    </main>
  )
}

function PasswordRecoveryScreen({ onComplete }) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [complete, setComplete] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (password !== confirmation) {
      setError('The passwords do not match.')
      return
    }
    setBusy(true)
    const { error: updateError } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (updateError) setError(updateError.message)
    else setComplete(true)
  }

  return <main className="auth-page"><section className="auth-panel"><div className="auth-card">
    <div className="brand auth-recovery-brand"><BrandWordmark /></div>
    <span className="eyebrow">ACCOUNT RECOVERY</span>
    <h2>{complete ? 'Password updated' : 'Choose a new password'}</h2>
    <p className="muted">{complete ? 'Your account is secure with the new password.' : 'Enter a new password for your account.'}</p>
    {error && <div className="alert alert-error" role="alert">{error}</div>}
    {complete
      ? <button className="primary-button auth-submit" onClick={onComplete}>Continue to Pingr <ArrowUpRight size={17} /></button>
      : <form onSubmit={submit} className="auth-form">
        <label>New password<input required type="password" autoComplete="new-password" minLength="8" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        <label>Confirm new password<input required type="password" autoComplete="new-password" minLength="8" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
        <button className="primary-button auth-submit" disabled={busy}>{busy ? <span className="spinner" /> : 'Update password'} {!busy && <ArrowUpRight size={17} />}</button>
      </form>}
  </div></section></main>
}

function App() {
  const [session, setSession] = useState(null)
  const [initializing, setInitializing] = useState(true)
  const [passwordRecovery, setPasswordRecovery] = useState(false)
  const [databaseSetupRequired, setDatabaseSetupRequired] = useState(false)
  const [profile, setProfile] = useState(null)
  const [conversations, setConversations] = useState([])
  const [publicGroups, setPublicGroups] = useState([])
  const [pinnedConversationIds, setPinnedConversationIds] = useState([])
  const [activeId, setActiveId] = useState(null)
  const [messages, setMessages] = useState([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [hasOlderMessages, setHasOlderMessages] = useState(false)
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false)
  const [activeStatus, setActiveStatus] = useState(null)
  const [friends, setFriends] = useState([])
  const [friendRequests, setFriendRequests] = useState([])
  const [friendRequestBusy, setFriendRequestBusy] = useState(null)
  const [groupMemberBusy, setGroupMemberBusy] = useState(null)
  const [groupAvatarBusy, setGroupAvatarBusy] = useState(false)
  const [groupAvatarCropFile, setGroupAvatarCropFile] = useState(null)
  const [blockedUsers, setBlockedUsers] = useState([])
  const [notifications, setNotifications] = useState([])
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0)
  const [hasOlderNotifications, setHasOlderNotifications] = useState(false)
  const [loadingOlderNotifications, setLoadingOlderNotifications] = useState(false)
  const [tab, setTab] = useState('chats')
  const [archiveBusyId, setArchiveBusyId] = useState(null)
  const [query, setQuery] = useState('')
  const [userSearch, setUserSearch] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [profilePreview, setProfilePreview] = useState(null)
  const [searching, setSearching] = useState(false)
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState(null)
  const [messageMenu, setMessageMenu] = useState(null)
  const [forwardingMessage, setForwardingMessage] = useState(null)
  const [forwardTargets, setForwardTargets] = useState([])
  const [forwardBusy, setForwardBusy] = useState(false)
  const [messageInfo, setMessageInfo] = useState(null)
  const [pinnedMessage, setPinnedMessage] = useState(null)
  const [showInfo, setShowInfo] = useState(false)
  const [showNotificationPanel, setShowNotificationPanel] = useState(false)
  const [showGallery, setShowGallery] = useState(false)
  const [galleryImages, setGalleryImages] = useState([])
  const [showEmoji, setShowEmoji] = useState(false)
  const [showAttach, setShowAttach] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recordedVoice, setRecordedVoice] = useState(null)
  const [voicePreviewUrl, setVoicePreviewUrl] = useState('')
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [voiceSending, setVoiceSending] = useState(false)
  const [showSettings, setShowSettings] = useState(() => window.location.hash.startsWith('#settings'))
  const [showGroup, setShowGroup] = useState(false)
  const [showMobileMenu, setShowMobileMenu] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('chatter-sidebar-collapsed') === 'true')
  const [pullRefreshProgress, setPullRefreshProgress] = useState(0)
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  const [notificationPreferences, setNotificationPreferences] = useState(DEFAULT_NOTIFICATION_PREFERENCES)
  const [notificationPreferencesAvailable, setNotificationPreferencesAvailable] = useState(false)
  const [pushToken, setPushToken] = useState('')
  const [pushToggleBusy, setPushToggleBusy] = useState(false)
  const [notificationPermission, setNotificationPermission] = useState(getNotificationPermissionState)
  const [connectionStatus, setConnectionStatus] = useState('connecting')
  const [theme, setTheme] = useState(localStorage.getItem('chatter-theme') || 'light')
  const [typingUsers, setTypingUsers] = useState({})
  const bottomRef = useRef(null)
  const chatCanvasRef = useRef(null)
  const activeIdRef = useRef(activeId)
  const tabRef = useRef(tab)
  const messagesRef = useRef(messages)
  const fileRef = useRef(null)
  const typingChannel = useRef(null)
  const recorderRef = useRef(null)
  const streamRef = useRef(null)
  const recordingTimerRef = useRef(null)
  const recordingStartedAtRef = useRef(0)
  const discardVoiceRecordingRef = useRef(false)
  const onlineUserIds = useRef(new Set())
  const notificationPreferencesRef = useRef(notificationPreferences)
  const notificationIdsRef = useRef(new Set())
  const notificationReadStateRef = useRef(new Map())
  const notificationRealtimeVersion = useRef(0)
  const audioContextRef = useRef(null)
  const pushTokenRef = useRef('')
  const pushToggleLockRef = useRef(false)
  const groupAvatarInputRef = useRef(null)
  const notificationPanelRef = useRef(null)
  const pullGestureRef = useRef(null)
  const messageMenuRef = useRef(null)
  const longPressTimerRef = useRef(null)
  const forwardMessageIdsRef = useRef(new Map())

  useEffect(() => {
    if (!recordedVoice) { setVoicePreviewUrl(''); return }
    const previewUrl = URL.createObjectURL(recordedVoice)
    setVoicePreviewUrl(previewUrl)
    return () => URL.revokeObjectURL(previewUrl)
  }, [recordedVoice])

  useEffect(() => {
    if (recorderRef.current?.state === 'recording') discardVoiceRecording()
    setRecordedVoice(null)
  }, [activeId])
  useEffect(() => { setShowGallery(false) }, [activeId])

  activeIdRef.current = activeId
  tabRef.current = tab
  messagesRef.current = messages
  useEffect(() => { notificationPreferencesRef.current = notificationPreferences }, [notificationPreferences])
  useEffect(() => {
    if (!showNotificationPanel) return
    function closeNotificationPanel(event) {
      if (!notificationPanelRef.current?.contains(event.target)) setShowNotificationPanel(false)
    }
    function handleNotificationPanelKey(event) {
      if (event.key === 'Escape') setShowNotificationPanel(false)
    }
    document.addEventListener('pointerdown', closeNotificationPanel)
    document.addEventListener('keydown', handleNotificationPanelKey)
    return () => {
      document.removeEventListener('pointerdown', closeNotificationPanel)
      document.removeEventListener('keydown', handleNotificationPanelKey)
    }
  }, [showNotificationPanel])

  useEffect(() => {
    if (!messageMenu) return undefined
    function closeMessageMenu(event) {
      if (!messageMenuRef.current?.contains(event.target)) setMessageMenu(null)
    }
    function closeMessageMenuOnEscape(event) {
      if (event.key === 'Escape') setMessageMenu(null)
    }
    document.addEventListener('pointerdown', closeMessageMenu)
    document.addEventListener('keydown', closeMessageMenuOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeMessageMenu)
      document.removeEventListener('keydown', closeMessageMenuOnEscape)
    }
  }, [messageMenu])

  useEffect(() => {
    setMessageMenu(null)
    setReplyTo(null)
    setMessageInfo(null)
  }, [activeId])

  const notify = useCallback((text) => {
    setToast(text)
    window.setTimeout(() => setToast(''), 3500)
  }, [])
  const activeConversation = conversations.find((conversation) => conversation.id === activeId)
  const isPlatformAdmin = session?.user?.app_metadata?.platform_role === 'admin'
  const activeMember = activeConversation?.members?.find((member) => member.id !== session?.user?.id)
  const activeMemberIsFriend = Boolean(activeMember && friends.some((friend) => friend.id === activeMember.id))
  const activeMemberRequest = activeMember && friendRequests.find((request) =>
    (request.sender_id === session?.user?.id && request.receiver_id === activeMember.id) ||
    (request.sender_id === activeMember.id && request.receiver_id === session?.user?.id)
  )
  const profilePreviewIsFriend = Boolean(profilePreview && friends.some((friend) => friend.id === profilePreview.id))
  const profilePreviewRequest = profilePreview && friendRequests.find((request) =>
    (request.sender_id === session?.user?.id && request.receiver_id === profilePreview.id) ||
    (request.sender_id === profilePreview.id && request.receiver_id === session?.user?.id)
  )
  const latestMessageId = messages.at(-1)?.id
  const firstUnreadMessageId = messages.find((message) =>
    message.sender_id !== session?.user?.id &&
    !message.message_receipts?.some((receipt) => receipt.user_id === session?.user?.id && receipt.read_at)
  )?.id
  const activeTitle = activeConversation?.is_group ? activeConversation.name : activeMember?.full_name || activeMember?.username || 'Conversation'
  const resolveCallPeer = useCallback((userId) =>
    friends.find((friend) => friend.id === userId) ||
    conversations.flatMap((conversation) => conversation.members || []).find((member) => member.id === userId) ||
    null,
  [friends, conversations])
  const calling = useCalling({ session, supabase, notify, resolvePeer: resolveCallPeer })
  const canCallActiveMember = Boolean(
    activeMember &&
    !activeConversation?.is_group &&
    activeMemberIsFriend &&
    !blockedUsers.includes(activeMember.id)
  )
  const filteredConversations = useMemo(() => conversations.filter((conversation) => {
    const person = conversation.members?.find((member) => member.id !== session?.user?.id)
    const title = conversation.is_group ? conversation.name : person?.full_name || person?.username || ''
    return title.toLowerCase().includes(query.toLowerCase()) ||
      conversation.last_message?.content?.toLowerCase().includes(query.toLowerCase())
  }), [conversations, query, session?.user?.id])

  function openSettingsPage() {
    const settingsUrl = new URL(import.meta.env.BASE_URL, window.location.origin)
    settingsUrl.hash = 'settings'
    const settingsTab = window.open(settingsUrl.toString(), '_blank')
    if (!settingsTab) {
      notify('Your browser blocked the Settings tab. Allow pop-ups for Pingr and try again.')
      return
    }
    settingsTab.opener = null
  }

  function toggleSidebar() {
    setSidebarCollapsed((current) => {
      const next = !current
      try {
        localStorage.setItem('chatter-sidebar-collapsed', String(next))
      } catch (error) {
        notify(`Could not save sidebar preference: ${error.message}`)
      }
      return next
    })
  }

  function closeSettingsPage() {
    const chatUrl = new URL(window.location.href)
    chatUrl.hash = ''
    window.history.replaceState(null, '', `${chatUrl.pathname}${chatUrl.search}`)
    setShowSettings(false)
  }

  function applyNotificationReadState(notificationId, readAt, wasUnread = false) {
    const previousReadAt = notificationReadStateRef.current.get(notificationId)
    if (readAt && (previousReadAt === null || (previousReadAt === undefined && wasUnread))) {
      setUnreadNotificationsCount((count) => Math.max(0, count - 1))
    }
    notificationReadStateRef.current.set(notificationId, readAt)
    setNotifications((current) => current.map((item) =>
      item.id === notificationId ? { ...item, read_at: readAt } : item))
  }

  function removeNotificationFromState(notificationId) {
    if (!notificationId) return
    if (notificationReadStateRef.current.has(notificationId) &&
      !notificationReadStateRef.current.get(notificationId)) {
      setUnreadNotificationsCount((count) => Math.max(0, count - 1))
    }
    notificationReadStateRef.current.delete(notificationId)
    notificationIdsRef.current.delete(notificationId)
    setNotifications((current) => current.filter((item) => item.id !== notificationId))
  }

  async function deleteNotification(notificationId) {
    const { data, error } = await supabase.from('notifications').delete()
      .eq('id', notificationId)
      .eq('user_id', session.user.id)
      .select('id')
    if (error) {
      notify(error.message)
      return
    }
    if (!data?.length) {
      notify('This notification is no longer available.')
      return
    }
    removeNotificationFromState(notificationId)
  }

  async function clearNotifications() {
    if (!notifications.length || !window.confirm('Delete all your notifications? This cannot be undone.')) return
    const { error } = await supabase.from('notifications').delete().eq('user_id', session.user.id)
    if (error) {
      notify(error.message)
      return
    }
    notificationIdsRef.current.clear()
    notificationReadStateRef.current.clear()
    setNotifications([])
    setUnreadNotificationsCount(0)
    setHasOlderNotifications(false)
    notify('Notifications deleted.')
  }

  const enableNotificationSound = useCallback(async () => {
    if (!window.AudioContext) {
      notify('Notification sounds are not supported in this browser.')
      return false
    }
    try {
      audioContextRef.current ||= new window.AudioContext()
      await audioContextRef.current.resume()
      return true
    } catch (error) {
      notify(`Could not enable notification sound: ${error.message}`)
      return false
    }
  }, [notify])

  const playNotificationSound = useCallback(async () => {
    if (!notificationPreferencesRef.current.sound_enabled || !window.AudioContext) return
    try {
      const context = audioContextRef.current || (audioContextRef.current = new window.AudioContext())
      if (context.state !== 'running') await context.resume()
      if (context.state !== 'running') return
      const oscillator = context.createOscillator()
      const volume = context.createGain()
      const now = context.currentTime
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(740, now)
      volume.gain.setValueAtTime(0.001, now)
      volume.gain.exponentialRampToValueAtTime(0.035, now + 0.02)
      volume.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
      oscillator.connect(volume)
      volume.connect(context.destination)
      oscillator.start(now)
      oscillator.stop(now + 0.19)
    } catch (error) {
      notify(`Could not play notification sound: ${error.message}`)
    }
  }, [notify])

  const updatePushToken = useCallback((token) => {
    const normalized = token || ''
    pushTokenRef.current = normalized
    setPushToken(normalized)
  }, [])

  const saveNotificationPreferences = useCallback(async (updates) => {
    if (!session?.user?.id) return false
    const merged = { ...notificationPreferencesRef.current, ...updates }
    const payload = {
      user_id: session.user.id,
      in_app_enabled: Boolean(merged.in_app_enabled),
      browser_push_enabled: Boolean(merged.browser_push_enabled),
      sound_enabled: Boolean(merged.sound_enabled),
      message_notifications_enabled: merged.message_notifications_enabled !== false,
      group_notifications_enabled: merged.group_notifications_enabled !== false,
      show_preview: merged.show_preview !== false,
      dnd_enabled: Boolean(merged.dnd_enabled),
      dnd_until: merged.dnd_until || null,
      muted_conversation_ids: Array.isArray(merged.muted_conversation_ids) ? merged.muted_conversation_ids : [],
      updated_at: new Date().toISOString(),
    }
    let { data, error } = await supabase.from('notification_preferences')
      .upsert(payload, { onConflict: 'user_id' })
      .select('*').single()
    if (error?.code === 'PGRST204') {
      const { message_notifications_enabled: _omit, ...legacyPayload } = payload
      const retry = await supabase.from('notification_preferences')
        .upsert(legacyPayload, { onConflict: 'user_id' })
        .select('*').single()
      data = retry.data
      error = retry.error
    }
    if (error) {
      notify(`Could not save notification settings: ${error.message}`)
      return false
    }
    const normalizedData = { ...DEFAULT_NOTIFICATION_PREFERENCES, ...data }
    notificationPreferencesRef.current = normalizedData
    setNotificationPreferences(normalizedData)
    return true
  }, [notify, session?.user?.id])

  const setBrowserPushEnabled = useCallback(async (enabled, silent = false) => {
    if (!session?.user?.id || pushToggleLockRef.current) return false
    const userId = session.user.id
    pushToggleLockRef.current = true
    setPushToggleBusy(true)
    try {
      if (!enabled) {
        setStoredPushState(userId, 'disabled')
        const registration = await getExistingPushRegistration()
        let token = pushTokenRef.current
        if (!token && registration) {
          token = await getExistingSubscriptionToken(registration)
        }
        if (token) {
          const { error } = await supabase.functions.invoke('manage-push-subscription', {
            body: { action: 'remove', token },
          })
          if (error) throw new Error(await getEdgeFunctionErrorMessage(error, 'Could not remove this browser subscription.'))
        }
        await revokeLocalBrowserPush(registration)
        updatePushToken('')

        const { data: listData, error: listError } = await supabase.functions.invoke('manage-push-subscription', {
          body: { action: 'list' },
        })
        const remainingCount = listError ? 0 : (listData?.devices?.length ?? 0)
        if (remainingCount === 0 && notificationPreferencesRef.current.browser_push_enabled) {
          if (!await saveNotificationPreferences({ browser_push_enabled: false })) return false
        }
        broadcastPushSync({ userId, token: '', enabled: false })
        if (!silent) {
          notify(remainingCount > 0
            ? 'Browser push notifications disabled on this browser. Other registered devices remain active.'
            : 'Browser push notifications disabled.')
        }
        return true
      }

      if (!isBrowserPushSupported()) {
        if (!silent) notify('Browser push notifications require HTTPS and a supported browser.')
        return false
      }
      if (!firebaseConfigured) {
        if (!silent) notify('Browser push is not configured yet. Add the Firebase web config and VAPID key to the deployment environment.')
        return false
      }
      if (Notification.permission === 'denied') {
        setNotificationPermission('denied')
        if (!silent) notify('Notifications are blocked in this browser. Allow them in site settings, then try again.')
        return false
      }

      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission()
      setNotificationPermission(permission)
      if (permission !== 'granted') {
        if (!silent) notify(permission === 'denied'
          ? 'Notifications were blocked in this browser. Allow them in site settings to enable push.'
          : 'Browser notification permission was not granted.')
        return false
      }

      const supported = await isSupported()
      if (!supported) {
        if (!silent) notify('Firebase push messaging is not supported in this browser.')
        return false
      }

      const serviceWorkerUrl = new URL(`${import.meta.env.BASE_URL}firebase-messaging-sw.js`, window.location.origin)
      Object.entries(firebaseConfig).forEach(([key, value]) => {
        if (value) serviceWorkerUrl.searchParams.set(key, value)
      })
      const registration = await navigator.serviceWorker.register(serviceWorkerUrl.toString(), {
        scope: import.meta.env.BASE_URL,
      })
      await waitForServiceWorkerActive(registration)

      const app = getApps().length ? getApp() : initializeApp(firebaseConfig)
      const messaging = getMessaging(app)
      let token = ''
      try {
        token = await getToken(messaging, {
          vapidKey: firebaseVapidKey,
          serviceWorkerRegistration: registration,
        })
      } catch (tokenError) {
        const staleSub = await registration.pushManager?.getSubscription().catch(() => null)
        if (staleSub && /applicationServerKey|subscription/i.test(tokenError?.message || '')) {
          await staleSub.unsubscribe().catch(() => {})
          token = await getToken(messaging, {
            vapidKey: firebaseVapidKey,
            serviceWorkerRegistration: registration,
          })
        } else {
          throw tokenError
        }
      }
      if (!token) {
        if (!silent) notify('Firebase did not provide a browser push token. Check the Firebase Web Push configuration.')
        return false
      }

      const { error } = await supabase.functions.invoke('manage-push-subscription', {
        body: { action: 'register', token, device_name: getBrowserDeviceName() },
      })
      if (error) throw new Error(await getEdgeFunctionErrorMessage(error, 'Could not register this browser for notifications.'))

      if (!notificationPreferencesRef.current.browser_push_enabled) {
        if (!await saveNotificationPreferences({ browser_push_enabled: true })) {
          await supabase.functions.invoke('manage-push-subscription', { body: { action: 'remove', token } })
          await revokeLocalBrowserPush(registration)
          updatePushToken('')
          return false
        }
      }

      setStoredPushState(userId, 'active')
      updatePushToken(token)
      broadcastPushSync({ userId, token, enabled: true })
      if (!silent) notify('Browser push notifications enabled on this device.')
      return true
    } catch (error) {
      if (!silent) {
        notify(enabled
          ? `Could not enable browser notifications: ${error.message}`
          : `Could not disable browser notifications: ${error.message}`)
      }
      return false
    } finally {
      pushToggleLockRef.current = false
      setPushToggleBusy(false)
    }
  }, [notify, saveNotificationPreferences, session?.user?.id, updatePushToken])

  async function markNotificationRead(notification) {
    if (notification.read_at) return
    const readAt = new Date().toISOString()
    const { data, error } = await supabase.from('notifications').update({ read_at: readAt })
      .eq('id', notification.id).eq('user_id', session.user.id).is('read_at', null).select('id')
    if (error) {
      notify(`Could not mark notification as read: ${error.message}`)
      return
    }
    if (data?.length) applyNotificationReadState(notification.id, readAt, true)
  }

  async function markAllNotificationsRead() {
    if (!unreadNotificationsCount) return
    const readAt = new Date().toISOString()
    const { error } = await supabase.from('notifications').update({ read_at: readAt })
      .eq('user_id', session.user.id).is('read_at', null)
    if (error) {
      notify(`Could not mark notifications as read: ${error.message}`)
      return
    }
    setNotifications((current) => current.map((item) =>
      item.read_at ? item : { ...item, read_at: readAt }))
    notificationReadStateRef.current.forEach((value, id) => {
      if (!value) notificationReadStateRef.current.set(id, readAt)
    })
    const { count, error: countError } = await supabase.from('notifications')
      .select('id', { count: 'exact', head: true }).eq('user_id', session.user.id).is('read_at', null)
    if (countError) notify(`Could not refresh notification count: ${countError.message}`)
    else setUnreadNotificationsCount(count || 0)
  }

  async function loadOlderNotifications() {
    const oldest = notifications.at(-1)
    if (!oldest || !hasOlderNotifications || loadingOlderNotifications) return
    setLoadingOlderNotifications(true)
    const { data, error } = await supabase.from('notifications').select('*')
      .eq('user_id', session.user.id)
      .or(`created_at.lt.${oldest.created_at},and(created_at.eq.${oldest.created_at},id.lt.${oldest.id})`)
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .limit(NOTIFICATION_PAGE_SIZE)
    setLoadingOlderNotifications(false)
    if (error) {
      notify(`Could not load older notifications: ${error.message}`)
      return
    }
    const olderRows = data || []
    olderRows.forEach((item) => notificationIdsRef.current.add(item.id))
    olderRows.forEach((item) => notificationReadStateRef.current.set(item.id, item.read_at))
    setNotifications((current) => {
      const byId = new Map(current.map((item) => [item.id, item]))
      olderRows.forEach((item) => byId.set(item.id, item))
      return [...byId.values()].sort((a, b) =>
        new Date(b.created_at) - new Date(a.created_at) || b.id.localeCompare(a.id))
    })
    setHasOlderNotifications(olderRows.length === NOTIFICATION_PAGE_SIZE)
  }

  async function openNotification(notification) {
    await markNotificationRead(notification)
    const conversationId = notification.data?.conversation_id
    if (typeof conversationId === 'string') {
      const conversation = conversations.find((item) => item.id === conversationId)
      if (!conversation) {
        notify('That conversation is no longer available to your account.')
        return
      }
      setTab('chats')
      setActiveId(conversation.id)
      setShowMobileMenu(false)
      return
    }
    if (notification.type === 'friend_request' || notification.type === 'friend_acceptance') {
      setTab('contacts')
      setShowMobileMenu(false)
    }
  }

  useEffect(() => {
    if (!session?.user?.id) {
      setPinnedConversationIds([])
      return
    }
    try {
      const savedPins = JSON.parse(localStorage.getItem(`chatter-pinned-${session.user.id}`) || '[]')
      setPinnedConversationIds(Array.isArray(savedPins) ? savedPins.filter((id) => typeof id === 'string') : [])
    } catch (error) {
      notify(`Could not load pinned chats: ${error.message}`)
      setPinnedConversationIds([])
    }
  }, [session?.user?.id, notify])

  useEffect(() => {
    if (!supabase) { setInitializing(false); return }
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) notify(error.message)
      setSession(data.session)
      setInitializing(false)
    })
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true)
      setSession(nextSession)
      setInitializing(false)
    })
    return () => data.subscription.unsubscribe()
  }, [notify])

  useEffect(() => {
    if (!session?.user?.id || showSettings || !window.matchMedia('(max-width: 700px)').matches) return
    const appUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`
    const guardState = { chatterMobileBackGuard: true }
    if (!window.history.state?.chatterMobileBackGuard) {
      window.history.pushState(guardState, '', appUrl)
    }

    function handleMobileBack() {
      if (!activeIdRef.current && tabRef.current === 'chats') return
      setActiveId(null)
      setTab('chats')
      setShowMobileMenu(false)
      setShowInfo(false)
      setShowGallery(false)
      setProfilePreview(null)
      setShowGroup(false)
      window.history.pushState(guardState, '', appUrl)
    }

    window.addEventListener('popstate', handleMobileBack)
    return () => window.removeEventListener('popstate', handleMobileBack)
  }, [session?.user?.id, showSettings])

  const loadWorkspace = useCallback(async () => {
    if (!session?.user) return
    const notificationVersion = notificationRealtimeVersion.current
    setDatabaseSetupRequired(false)
    const user = session.user
    const profileColumns = 'id,user_id,username,full_name,bio,avatar_url,discoverable,show_online_status,show_last_seen,created_at'
    const { data: ownProfile, error: profileError } = await supabase.from('profiles').select(profileColumns).eq('id', user.id).maybeSingle()
    if (profileError) {
      if (profileError.code === 'PGRST205') setDatabaseSetupRequired(true)
      else notify(profileError.message)
      return
    }
    if (!ownProfile) {
      const { data: created, error: createError } = await supabase.from('profiles').insert({
        id: user.id,
        full_name: user.user_metadata?.full_name || 'New user',
        username: user.user_metadata?.username || `user_${user.id.slice(0, 8)}`,
      }).select(profileColumns).single()
      if (createError) notify(createError.message)
      else setProfile(created)
    } else setProfile(ownProfile)

    const [{ data: memberRows, error: convError }, { data: summaryRows, error: summaryError }, { data: friendRows, error: friendError },
      { data: requestRows, error: requestError }, { data: notificationRows, error: notificationError },
      { data: unreadCountResult, error: unreadCountError }, { data: preferenceRow, error: preferenceError },
      { data: blockedRows, error: blockedError },
      { data: archivedRows, error: archivedError }] = await Promise.all([
      supabase.from('conversation_members').select('conversation_id, conversations(id, name, description, avatar_url, is_group, is_public, created_by, updated_at, conversation_members(user_id, role, profiles(id, username, full_name, avatar_url, bio, show_online_status)))').eq('user_id', user.id),
      supabase.rpc('get_conversation_summaries'),
      supabase.from('friendships').select('user_id, friend_id, profiles!friendships_friend_id_fkey(id, username, full_name, avatar_url, bio, show_online_status)').eq('user_id', user.id),
      supabase.from('friend_requests')
        .select('id,sender_id,receiver_id,status,created_at,sender:profiles!friend_requests_sender_id_fkey(id,username,full_name,avatar_url),receiver:profiles!friend_requests_receiver_id_fkey(id,username,full_name,avatar_url)')
        .or(`sender_id.eq.${user.id},receiver_id.eq.${user.id}`).neq('status', 'accepted'),
      supabase.from('notifications').select('*').eq('user_id', user.id)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(NOTIFICATION_PAGE_SIZE),
      supabase.from('notifications').select('id', { count: 'exact', head: true })
        .eq('user_id', user.id).is('read_at', null),
      supabase.from('notification_preferences').select('*').eq('user_id', user.id).maybeSingle(),
      supabase.from('blocked_users').select('blocked_id').eq('blocker_id', user.id),
      supabase.rpc('get_my_archived_conversations'),
    ])
    if ([convError, friendError, requestError, notificationError, unreadCountError, blockedError].some((error) => error?.code === 'PGRST205')) {
      setDatabaseSetupRequired(true)
      return
    }
    for (const loadError of [convError, friendError, requestError, notificationError, unreadCountError, blockedError]) if (loadError) notify(loadError.message)
    if (preferenceError?.code === 'PGRST205') {
      setNotificationPreferencesAvailable(false)
      notify('Apply the notification preferences and web push migration to enable notification settings.')
    } else {
      setNotificationPreferencesAvailable(true)
      if (preferenceError) notify(preferenceError.message)
    }
    if (archivedError) notify(archivedError.code === 'PGRST202'
      ? 'Archived chats need supabase/migrations/20261217000000_per_user_archived_chats.sql applied in Supabase. Refresh the app afterward.'
      : archivedError.message)
    const archivedById = new Map((archivedRows || []).map((row) => [row.conversation_id, row.archived_at]))
    let availableSummaries = summaryRows || []
    if (summaryError?.code === 'PGRST202') {
      const { data: legacyRows, error: legacyError } = await supabase.from('conversation_members')
        .select('conversation_id, last_read_at, conversations(id, messages(id, content, created_at, sender_id, deleted_at))')
        .eq('user_id', user.id)
      if (legacyError) notify(legacyError.message)
      else {
        availableSummaries = (legacyRows || []).map((row) => {
          const messages = (row.conversations?.messages || [])
            .filter((message) => !message.deleted_at)
            .sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id.localeCompare(b.id))
          const latest = messages.at(-1)
          return {
            conversation_id: row.conversation_id,
            last_message_id: latest?.id,
            last_message_content: latest?.content,
            last_message_created_at: latest?.created_at,
            last_message_sender_id: latest?.sender_id,
            unread_count: messages.filter((message) => message.sender_id !== user.id &&
              (!row.last_read_at || new Date(message.created_at) > new Date(row.last_read_at))).length,
          }
        })
        notify('Chat database migration is missing. Chats are loading in compatibility mode; apply the chat migration to restore optimized summaries and pinning.')
      }
    } else if (summaryError) notify(summaryError.message)
    const summariesById = new Map(availableSummaries.map((summary) => [summary.conversation_id, summary]))
    const seen = new Set()
    const normalized = (memberRows || []).flatMap((row) => {
      const conversation = row.conversations
      if (!conversation || seen.has(conversation.id)) return []
      seen.add(conversation.id)
      const members = (conversation.conversation_members || []).map((member) => member.profiles ? {
        ...member.profiles, role: member.role,
        is_online: member.profiles.show_online_status && onlineUserIds.current.has(member.profiles.id),
      } : null).filter(Boolean)
      const summary = summariesById.get(conversation.id)
      const lastMessage = summary?.last_message_id ? {
        id: summary.last_message_id,
        content: summary.last_message_content,
        created_at: summary.last_message_created_at,
        sender_id: summary.last_message_sender_id,
      } : null
      return [{ ...conversation, archived_at: archivedById.get(conversation.id) || null, members, last_message: lastMessage, unread: Number(summary?.unread_count || 0) }]
    }).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
    setConversations(normalized)
    setFriends((friendRows || []).map((row) => row.profiles && ({
      ...row.profiles, is_online: row.profiles.show_online_status && onlineUserIds.current.has(row.profiles.id),
    })).filter(Boolean))
    setFriendRequests(requestRows || [])
    setBlockedUsers((blockedRows || []).map((row) => row.blocked_id))
    const loadedNotifications = notificationRows || []
    if (notificationVersion === notificationRealtimeVersion.current) {
      notificationIdsRef.current = new Set(loadedNotifications.map((item) => item.id))
      notificationReadStateRef.current = new Map(loadedNotifications.map((item) => [item.id, item.read_at]))
      setNotifications(loadedNotifications)
      setUnreadNotificationsCount(unreadCountResult?.count || 0)
      setHasOlderNotifications(loadedNotifications.length === NOTIFICATION_PAGE_SIZE)
    }
    const loadedPreferences = { ...DEFAULT_NOTIFICATION_PREFERENCES, ...(preferenceRow || {}) }
    notificationPreferencesRef.current = loadedPreferences
    setNotificationPreferences(loadedPreferences)
    setActiveId((current) => current && normalized.some((conversation) => conversation.id === current) ? current : null)
  }, [session, notify])

  const refreshNotifications = useCallback(async () => {
    if (!session?.user?.id) return
    const version = notificationRealtimeVersion.current
    const [{ data, error }, { count, error: countError }] = await Promise.all([
      supabase.from('notifications').select('*').eq('user_id', session.user.id)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(NOTIFICATION_PAGE_SIZE),
      supabase.from('notifications').select('id', { count: 'exact', head: true })
        .eq('user_id', session.user.id).is('read_at', null),
    ])
    if (error) notify(`Could not refresh notifications: ${error.message}`)
    if (countError) notify(`Could not refresh notification count: ${countError.message}`)
    if (error || countError || version !== notificationRealtimeVersion.current) return
    const rows = data || []
    rows.forEach((item) => {
      notificationIdsRef.current.add(item.id)
      notificationReadStateRef.current.set(item.id, item.read_at)
    })
    setNotifications((current) => {
      const byId = new Map(current.map((item) => [item.id, item]))
      rows.forEach((item) => byId.set(item.id, item))
      return [...byId.values()].sort((a, b) =>
        new Date(b.created_at) - new Date(a.created_at) || b.id.localeCompare(a.id))
    })
    setUnreadNotificationsCount(count || 0)
    if (rows.length === NOTIFICATION_PAGE_SIZE) setHasOlderNotifications(true)
  }, [notify, session?.user?.id])

  useEffect(() => { if (session) loadWorkspace() }, [session, loadWorkspace])

  useEffect(() => {
    if (!('Notification' in window)) return
    let permissionStatus = null
    const refreshPermission = () => {
      const nextPermission = getNotificationPermissionState()
      setNotificationPermission(nextPermission)
      if (nextPermission !== 'granted' && pushTokenRef.current && session?.user?.id && !pushToggleLockRef.current) {
        void setBrowserPushEnabled(false, true)
      }
    }
    refreshPermission()
    window.addEventListener('focus', refreshPermission)
    document.addEventListener('visibilitychange', refreshPermission)
    navigator.permissions?.query({ name: 'notifications' }).then((status) => {
      permissionStatus = status
      status.onchange = refreshPermission
    }).catch(() => {})
    return () => {
      window.removeEventListener('focus', refreshPermission)
      document.removeEventListener('visibilitychange', refreshPermission)
      if (permissionStatus) permissionStatus.onchange = null
    }
  }, [session?.user?.id, setBrowserPushEnabled])

  useEffect(() => {
    const userId = session?.user?.id
    if (!userId) return
    function applySyncPayload(detail) {
      if (!detail || detail.userId !== userId) return
      updatePushToken(detail.token || '')
    }
    let channel = null
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel(PUSH_SYNC_CHANNEL_NAME)
        channel.onmessage = (event) => applySyncPayload(event.data)
      }
    } catch {
      channel = null
    }
    function handleStorage(event) {
      if (event.key !== PUSH_SYNC_STORAGE_KEY || !event.newValue) return
      try {
        applySyncPayload(JSON.parse(event.newValue))
      } catch {
        // Ignore malformed sync events.
      }
    }
    window.addEventListener('storage', handleStorage)
    return () => {
      window.removeEventListener('storage', handleStorage)
      channel?.close()
    }
  }, [session?.user?.id, updatePushToken])

  useEffect(() => {
    if (!session?.user?.id || !notificationPreferencesAvailable ||
      !firebaseConfigured || !isBrowserPushSupported()) {
      updatePushToken('')
      return
    }
    let active = true
    async function syncExistingPushDevice() {
      if (pushToggleLockRef.current) return
      const userId = session.user.id
      const storedState = getStoredPushState(userId)
      const registration = await getExistingPushRegistration()
      const existingSubscription = await registration?.pushManager?.getSubscription().catch(() => null)
      const permission = getNotificationPermissionState()
      if (active) setNotificationPermission(permission)

      if (!notificationPreferences.browser_push_enabled) {
        if (existingSubscription && storedState === 'active') {
          await revokeLocalBrowserPush(registration)
          setStoredPushState(userId, 'disabled')
        }
        if (active) updatePushToken('')
        return
      }

      if (permission !== 'granted') {
        if (active) updatePushToken('')
        return
      }

      if (storedState === 'disabled') {
        if (existingSubscription) await revokeLocalBrowserPush(registration)
        if (active) updatePushToken('')
        return
      }

      if (storedState === 'signed_out') {
        if (active) await setBrowserPushEnabled(true, true)
        return
      }

      if (!existingSubscription) {
        if (active) updatePushToken('')
        return
      }

      const token = await getExistingSubscriptionToken(registration)
      if (!active) return
      if (!token) {
        updatePushToken('')
        return
      }

      const { data, error } = await supabase.functions.invoke('manage-push-subscription', {
        body: { action: 'list', token },
      })
      if (!active || error) return
      if (data?.current_device_id) {
        setStoredPushState(userId, 'active')
        updatePushToken(token)
      } else if (storedState === 'active') {
        await revokeLocalBrowserPush(registration)
        setStoredPushState(userId, 'disabled')
        updatePushToken('')
      } else {
        updatePushToken('')
      }
    }
    void syncExistingPushDevice()
    return () => { active = false }
  }, [session?.user?.id, notificationPreferencesAvailable, notificationPreferences.browser_push_enabled, setBrowserPushEnabled, updatePushToken])

  const loadPushDevices = useCallback(async () => {
    let token = pushTokenRef.current
    if (!token && isBrowserPushSupported() && getNotificationPermissionState() === 'granted') {
      const registration = await getExistingPushRegistration()
      if (registration) token = await getExistingSubscriptionToken(registration)
    }
    const { data, error } = await supabase.functions.invoke('manage-push-subscription', {
      body: { action: 'list', ...(token ? { token } : {}) },
    })
    if (error) throw new Error(await getEdgeFunctionErrorMessage(error, 'Could not load registered devices.'))
    if (data?.current_device_id && token && session?.user?.id && getStoredPushState(session.user.id) !== 'disabled') {
      updatePushToken(token)
    } else if (!data?.current_device_id && pushTokenRef.current) {
      if (session?.user?.id) setStoredPushState(session.user.id, 'disabled')
      updatePushToken('')
    }
    return data
  }, [session?.user?.id, updatePushToken])

  const removePushDevice = useCallback(async (subscriptionId) => {
    const { data, error } = await supabase.functions.invoke('manage-push-subscription', {
      body: { action: 'remove_device', subscription_id: subscriptionId },
    })
    if (error) {
      notify(await getEdgeFunctionErrorMessage(error, 'Could not remove this device.'))
      return false
    }
    let remainingCount = data?.remaining_count
    if (typeof remainingCount !== 'number') {
      const { data: listData } = await supabase.functions.invoke('manage-push-subscription', { body: { action: 'list' } })
      remainingCount = listData?.devices?.length ?? 1
    }
    if (remainingCount === 0 && notificationPreferencesRef.current.browser_push_enabled) {
      await saveNotificationPreferences({ browser_push_enabled: false })
    }
    return true
  }, [notify, saveNotificationPreferences])

  const disableAllPushDevices = useCallback(async () => {
    if (!session?.user?.id || pushToggleLockRef.current) return false
    const userId = session.user.id
    pushToggleLockRef.current = true
    setPushToggleBusy(true)
    try {
      setStoredPushState(userId, 'disabled')
      const { error } = await supabase.functions.invoke('manage-push-subscription', {
        body: { action: 'remove_all' },
      })
      if (error) {
        const { data: listData, error: listError } = await supabase.functions.invoke('manage-push-subscription', {
          body: { action: 'list' },
        })
        if (listError) throw new Error(await getEdgeFunctionErrorMessage(listError, 'Could not load registered devices.'))
        for (const device of listData?.devices || []) {
          const { error: removeError } = await supabase.functions.invoke('manage-push-subscription', {
            body: { action: 'remove_device', subscription_id: device.id },
          })
          if (removeError) throw new Error(await getEdgeFunctionErrorMessage(removeError, 'Could not remove registered devices.'))
        }
      }
      const registration = await getExistingPushRegistration()
      await revokeLocalBrowserPush(registration)
      updatePushToken('')
      if (!await saveNotificationPreferences({ browser_push_enabled: false })) return false
      broadcastPushSync({ userId, token: '', enabled: false })
      notify('Browser push notifications disabled on all devices.')
      return true
    } catch (error) {
      notify(`Could not disable all devices: ${error.message}`)
      return false
    } finally {
      pushToggleLockRef.current = false
      setPushToggleBusy(false)
    }
  }, [notify, saveNotificationPreferences, session?.user?.id, updatePushToken])

  useEffect(() => {
    if (!session?.user?.id) return
    const url = new URL(window.location.href)
    const conversationId = url.searchParams.get('conversation')
    if (conversationId && conversations.some((conversation) => conversation.id === conversationId)) {
      setTab('chats')
      setActiveId(conversationId)
      setShowMobileMenu(false)
      url.searchParams.delete('conversation')
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
      return
    }
    if (url.searchParams.get('activity') === 'people') {
      setTab('contacts')
      url.searchParams.delete('activity')
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [session?.user?.id, conversations])

  useEffect(() => {
    if (tab !== 'groups' || !session?.user?.id) return
    let active = true
    supabase.from('conversations')
      .select('id, name, description, avatar_url, created_by, updated_at, is_public')
      .eq('is_group', true)
      .eq('is_public', true)
      .order('updated_at', { ascending: false })
      .limit(100)
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          notify(`Could not discover public groups: ${error.message}`)
          return
        }
        setPublicGroups(data || [])
      }).catch((error) => {
        if (active) notify(`Could not discover public groups: ${error.message}`)
      })
    return () => { active = false }
  }, [tab, session?.user?.id, notify])

  useEffect(() => {
    if (!session?.user || !supabase) return
    const channel = supabase.channel(`workspace-${session.user.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, ({ new: message }) => {
        if (!message?.conversation_id) return
        setConversations((current) => current.map((conversation) => {
          if (conversation.id !== message.conversation_id) return conversation
          const isIncoming = message.sender_id !== session.user.id
          const isOpen = activeIdRef.current === conversation.id
          return {
            ...conversation,
            updated_at: message.created_at,
            last_message: message,
            unread: isIncoming && !isOpen ? conversation.unread + 1 : conversation.unread,
          }
        }).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)))
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friend_requests', filter: `receiver_id=eq.${session.user.id}` }, () => loadWorkspace())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friend_requests', filter: `sender_id=eq.${session.user.id}` }, () => loadWorkspace())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${session.user.id}` }, (payload) => {
        notificationRealtimeVersion.current += 1
        if (payload.eventType === 'UPDATE' && payload.new?.id) {
          const oldHasReadState = Object.prototype.hasOwnProperty.call(payload.old || {}, 'read_at')
          const previousReadAt = oldHasReadState
            ? payload.old.read_at
            : notificationReadStateRef.current.get(payload.new.id)
          if (payload.new.read_at && previousReadAt === null) {
            applyNotificationReadState(payload.new.id, payload.new.read_at, true)
          } else {
            notificationReadStateRef.current.set(payload.new.id, payload.new.read_at)
            if (payload.new.read_at && previousReadAt === undefined) {
              supabase.from('notifications').select('id', { count: 'exact', head: true })
                .eq('user_id', session.user.id).is('read_at', null)
                .then(({ count, error }) => {
                  if (error) notify(`Could not refresh notification count: ${error.message}`)
                  else setUnreadNotificationsCount(count || 0)
                })
            }
          }
          setNotifications((current) => current.map((item) =>
            item.id === payload.new.id ? { ...item, ...payload.new } : item))
          return
        }
        if (payload.eventType === 'DELETE') {
          const deletedId = payload.old?.id
          if (!deletedId) return
          removeNotificationFromState(deletedId)
          supabase.from('notifications').select('id', { count: 'exact', head: true })
            .eq('user_id', session.user.id).is('read_at', null)
            .then(({ count, error }) => {
              if (error) notify(`Could not refresh notification count: ${error.message}`)
              else setUnreadNotificationsCount(count || 0)
            })
          return
        }
        if (payload.eventType !== 'INSERT') return
        if (!payload.new?.id || notificationIdsRef.current.has(payload.new.id)) return
        notificationIdsRef.current.add(payload.new.id)
        notificationReadStateRef.current.set(payload.new.id, payload.new.read_at)
        setNotifications((current) => current.some((item) => item.id === payload.new.id)
          ? current
          : [payload.new, ...current])
        if (!payload.new.read_at) setUnreadNotificationsCount((count) => count + 1)
        playNotificationSound()
        if (notificationPreferencesRef.current.browser_push_enabled &&
          pushTokenRef.current &&
          'Notification' in window && Notification.permission === 'granted' &&
          'serviceWorker' in navigator) {
          const iconUrl = getPublicAssetUrl('pingr-icon.png')
          void getExistingPushRegistration().then((registration) => {
            if (!registration) return
            return registration.showNotification(
              payload.new.title || 'Pingr',
              {
                body: getNotificationBody(payload.new, notificationPreferencesRef.current.show_preview),
                icon: iconUrl,
                badge: iconUrl,
                silent: true,
                tag: payload.new.id,
                data: { url: getNotificationTargetUrl(payload.new) },
              },
            )
          }).catch(() => {})
        }
      })
    if (notificationPreferencesAvailable) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'notification_preferences', filter: `user_id=eq.${session.user.id}` }, (payload) => {
        const nextPreferences = payload.new?.user_id
          ? { ...DEFAULT_NOTIFICATION_PREFERENCES, ...payload.new }
          : DEFAULT_NOTIFICATION_PREFERENCES
        notificationPreferencesRef.current = nextPreferences
        setNotificationPreferences(nextPreferences)
      })
    }
    channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setConnectionStatus('connected')
          void refreshNotifications()
        }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setConnectionStatus('disconnected')
        else setConnectionStatus('connecting')
      })
    const presence = supabase.channel('online-presence', { config: { presence: { key: session.user.id } } })
    let heartbeatId
    presence.on('presence', { event: 'sync' }, () => {
      const onlineIds = Object.keys(presence.presenceState())
      onlineUserIds.current = new Set(onlineIds)
      setConversations((current) => current.map((conversation) => ({
        ...conversation,
        members: conversation.members?.map((member) => ({ ...member, is_online: member.show_online_status && (onlineIds.includes(member.id) || member.id === session.user.id) })),
      })))
      setFriends((current) => current.map((friend) => ({ ...friend, is_online: friend.show_online_status && onlineIds.includes(friend.id) })))
    }).subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        const updatePresence = async () => {
          await presence.track({ online_at: new Date().toISOString() })
          const { error } = await supabase.from('profiles').update({ is_online: true, last_seen_at: new Date().toISOString() }).eq('id', session.user.id)
          if (error) notify(error.message)
        }
        await updatePresence()
        heartbeatId = window.setInterval(updatePresence, 60000)
      }
    })
    return () => {
      if (heartbeatId) window.clearInterval(heartbeatId)
      supabase.removeChannel(channel)
      supabase.removeChannel(presence)
      supabase.from('profiles').update({ is_online: false, last_seen_at: new Date().toISOString() }).eq('id', session.user.id)
        .then(({ error }) => { if (error) notify(error.message) })
    }
  }, [session, loadWorkspace, refreshNotifications, notify, playNotificationSound, notificationPreferencesAvailable])

  useEffect(() => {
    if (!activeId || !session?.user) { setMessages([]); setHasOlderMessages(false); setMessagesLoading(false); return }
    let alive = true
    setMessagesLoading(true)
    const pendingRefreshes = new Set()
    let refreshTimer
    let syncTimer
    let syncInProgress = false
    let syncErrorReported = false
    async function refreshPinnedBanner() {
      const { data, error } = await supabase.from('messages').select(MESSAGE_SELECT)
        .eq('conversation_id', activeId).is('deleted_at', null).is('my_deletion', null)
        .eq('is_pinned', true).order('pinned_at', { ascending: false }).limit(1).maybeSingle()
      if (error) { notify(error.message); return }
      if (alive) setPinnedMessage(data || null)
    }
    async function refreshRealtimeMessage(messageId) {
      if (!messageId || !alive) return
      const { data, error } = await supabase.from('messages')
        .select(MESSAGE_SELECT)
        .eq('id', messageId).eq('conversation_id', activeId).is('deleted_at', null).is('my_deletion', null).maybeSingle()
      if (error) { notify(error.message); return }
      if (!alive) return
      if (!data) {
        setMessages((current) => current.filter((message) => message.id !== messageId))
        return
      }
      const [updatedMessage] = await addSignedAttachmentUrls([data], notify)
      setMessages((current) => {
        if (!current.some((message) => message.id === messageId)) {
          return [...current, updatedMessage].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id.localeCompare(b.id))
        }
        return current.map((message) => message.id === messageId ? updatedMessage : message)
      })
      if (updatedMessage.sender_id !== session.user.id) {
        const receivedAt = new Date().toISOString()
        const { error: receiptError } = await supabase.from('message_receipts')
          .update({ delivered_at: receivedAt, read_at: receivedAt })
          .eq('message_id', messageId).eq('user_id', session.user.id)
        if (receiptError) notify(receiptError.message)
      }
    }
    async function refreshRealtimeMessages(messageIds) {
      const ids = [...new Set(messageIds)].filter((id) => messagesRef.current.some((message) => message.id === id))
      if (!ids.length || !alive) return
      const { data, error } = await supabase.from('messages')
        .select(MESSAGE_SELECT)
        .eq('conversation_id', activeId).is('deleted_at', null).is('my_deletion', null).in('id', ids)
      if (error) { notify(error.message); return }
      if (!alive) return
      const refreshed = await addSignedAttachmentUrls(data || [], notify)
      const refreshedById = new Map(refreshed.map((message) => [message.id, message]))
      setMessages((current) => current
        .filter((message) => !ids.includes(message.id) || refreshedById.has(message.id))
        .map((message) => refreshedById.get(message.id) || message))
    }
    function queueMessageRefresh(messageId) {
      if (!messageId || !messagesRef.current.some((message) => message.id === messageId)) return
      pendingRefreshes.add(messageId)
      window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => {
        const ids = [...pendingRefreshes]
        pendingRefreshes.clear()
        refreshRealtimeMessages(ids)
      }, 120)
    }
    async function loadMessages() {
      const { data, error } = await supabase.from('messages')
        .select(MESSAGE_SELECT)
        .eq('conversation_id', activeId).is('deleted_at', null).is('my_deletion', null)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(MESSAGE_PAGE_SIZE)
      if (error) {
        if (alive) setMessagesLoading(false)
        notify(error.message)
        return
      }
      const page = await addSignedAttachmentUrls(data || [], notify)
      if (alive) {
        setMessagesLoading(false)
        setHasOlderMessages(page.length === MESSAGE_PAGE_SIZE)
        setMessages((current) => {
          if (!current.length) return page.reverse()
          const byId = new Map(current.map((message) => [message.id, message]))
          page.forEach((message) => byId.set(message.id, message))
          return [...byId.values()].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id.localeCompare(b.id))
        })
      }
      if (!alive) return
      const { error: readError } = await supabase.from('conversation_members').update({ last_read_at: new Date().toISOString() }).eq('conversation_id', activeId).eq('user_id', session.user.id)
      if (readError) notify(readError.message)
      else setConversations((current) => current.map((conversation) => conversation.id === activeId ? { ...conversation, unread: 0 } : conversation))
      const receivedIds = page.filter((message) => message.sender_id !== session.user.id).map((message) => message.id)
      if (receivedIds.length) {
        const receivedAt = new Date().toISOString()
        const { error: receiptError } = await supabase.from('message_receipts')
          .update({ delivered_at: receivedAt, read_at: receivedAt })
          .eq('user_id', session.user.id).in('message_id', receivedIds)
        if (receiptError) notify(receiptError.message)
      }
    }
    async function syncMissedMessages() {
      if (!alive || syncInProgress) return
      syncInProgress = true
      try {
        const latest = messagesRef.current.filter((message) => message.conversation_id === activeId).at(-1)
        let request = supabase.from('messages')
          .select(MESSAGE_SELECT)
          .eq('conversation_id', activeId).is('deleted_at', null).is('my_deletion', null)
        if (latest) {
          request = request.or(`created_at.gt.${latest.created_at},and(created_at.eq.${latest.created_at},id.gt.${latest.id})`)
        }
        const { data, error } = await request
          .order('created_at', { ascending: Boolean(latest) })
          .order('id', { ascending: Boolean(latest) })
          .limit(MESSAGE_PAGE_SIZE)
        if (error) {
          if (!syncErrorReported) notify(`Could not sync new messages: ${error.message}`)
          syncErrorReported = true
          return
        }
        syncErrorReported = false
        if (!alive || !data?.length) return
        const newRows = latest ? data : data.slice().reverse()
        const hydrated = await addSignedAttachmentUrls(newRows, notify)
        if (!alive) return
        setMessages((current) => {
          const byId = new Map(current.map((message) => [message.id, message]))
          hydrated.forEach((message) => byId.set(message.id, message))
          return [...byId.values()].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id.localeCompare(b.id))
        })
        const lastMessage = hydrated.at(-1)
        if (lastMessage) {
          setConversations((current) => current.map((conversation) => conversation.id === activeId
            ? { ...conversation, last_message: lastMessage, updated_at: lastMessage.created_at, unread: 0 }
            : conversation))
        }
        const receivedIds = newRows.filter((message) => message.sender_id !== session.user.id).map((message) => message.id)
        if (receivedIds.length) {
          const readAt = new Date().toISOString()
          const { error: memberError } = await supabase.from('conversation_members')
            .update({ last_read_at: readAt }).eq('conversation_id', activeId).eq('user_id', session.user.id)
          if (memberError) notify(memberError.message)
          const { error: receiptError } = await supabase.from('message_receipts')
            .update({ delivered_at: readAt, read_at: readAt })
            .eq('user_id', session.user.id).in('message_id', receivedIds)
          if (receiptError) notify(receiptError.message)
        }
      } catch (error) {
        if (!syncErrorReported) notify(`Could not sync new messages: ${error.message}`)
        syncErrorReported = true
      } finally {
        syncInProgress = false
      }
    }
    setMessages([])
    setHasOlderMessages(false)
    setPinnedMessage(null)
    void refreshPinnedBanner()
    loadMessages()
    syncTimer = window.setInterval(syncMissedMessages, 5000)
    const channel = supabase.channel(`messages-${activeId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `conversation_id=eq.${activeId}` }, (payload) => {
        refreshRealtimeMessage(payload.new?.id || payload.old?.id)
        if (payload.new?.is_pinned !== payload.old?.is_pinned) void refreshPinnedBanner()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, (payload) => {
        queueMessageRefresh(payload.new?.message_id || payload.old?.message_id)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_receipts' }, (payload) => {
        queueMessageRefresh(payload.new?.message_id || payload.old?.message_id)
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'message_deletions', filter: `user_id=eq.${session.user.id}` }, (payload) => {
        setMessages((current) => current.filter((message) => message.id !== payload.new?.message_id))
        if (pinnedMessage?.id === payload.new?.message_id) void refreshPinnedBanner()
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') setConnectionStatus('connected')
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setConnectionStatus('disconnected')
        else setConnectionStatus('connecting')
      })
    typingChannel.current = supabase.channel(`typing-${activeId}`)
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        setTypingUsers((current) => ({ ...current, [payload.userId]: payload.isTyping }))
        window.setTimeout(() => setTypingUsers((current) => ({ ...current, [payload.userId]: false })), 2500)
      }).subscribe()
    return () => { alive = false; window.clearTimeout(refreshTimer); window.clearInterval(syncTimer); supabase.removeChannel(channel); if (typingChannel.current) supabase.removeChannel(typingChannel.current) }
  }, [activeId, session, notify])

  useEffect(() => {
    if (!activeMember?.id || activeConversation?.is_group) { setActiveStatus(null); return }
    let active = true
    supabase.rpc('get_profile_status', { other_user: activeMember.id }).then(({ data, error }) => {
      if (error) { notify(error.message); return }
      if (active) setActiveStatus(data?.[0] || null)
    })
    return () => { active = false }
  }, [activeMember?.id, activeConversation?.is_group, notify])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [latestMessageId, activeId])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('chatter-theme', theme)
  }, [theme])
  useEffect(() => {
    if (!session?.user || !activeId) return
    const timeout = window.setTimeout(() => {
      typingChannel.current?.send({ type: 'broadcast', event: 'typing', payload: { userId: session.user.id, isTyping: false } })
    }, 1400)
    return () => window.clearTimeout(timeout)
  }, [draft, session, activeId])

  useEffect(() => () => {
    discardVoiceRecordingRef.current = true
    window.clearInterval(recordingTimerRef.current)
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    streamRef.current?.getTracks().forEach((track) => track.stop())
  }, [])

  async function searchUsers(event, searchValue = userSearch) {
    event.preventDefault()
    const value = searchValue.trim().replace(/^@/, '')
    if (!value) { setSearchResults([]); return }
    setSearching(true)
    const { data, error } = await supabase.rpc('search_profiles', { search_term: value })
    setSearching(false)
    if (error) notify(error.message)
    else setSearchResults((data || []).filter((person) => person.id !== session.user.id))
  }

  async function loadOlderMessages() {
    const oldestMessage = messages[0]
    if (!activeId || !oldestMessage || !hasOlderMessages || loadingOlderMessages) return
    const canvas = chatCanvasRef.current
    const previousHeight = canvas?.scrollHeight || 0
    const previousTop = canvas?.scrollTop || 0
    const conversationId = activeId
    setLoadingOlderMessages(true)
    try {
      const { data, error } = await supabase.from('messages')
        .select(MESSAGE_SELECT)
        .eq('conversation_id', conversationId).is('deleted_at', null).is('my_deletion', null)
        .or(`created_at.lt.${oldestMessage.created_at},and(created_at.eq.${oldestMessage.created_at},id.lt.${oldestMessage.id})`)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(MESSAGE_PAGE_SIZE)
      if (error) { notify(error.message); return }
      if (conversationId !== activeId) return
      const olderPage = await addSignedAttachmentUrls(data || [], notify)
      setMessages((current) => {
        const byId = new Map(current.map((message) => [message.id, message]))
        olderPage.forEach((message) => byId.set(message.id, message))
        return [...byId.values()].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id.localeCompare(b.id))
      })
      setHasOlderMessages(olderPage.length === MESSAGE_PAGE_SIZE)
      requestAnimationFrame(() => {
        if (chatCanvasRef.current === canvas && canvas) {
          canvas.scrollTop = previousTop + canvas.scrollHeight - previousHeight
        }
      })
    } catch (error) {
      notify(`Could not load older messages: ${error.message}`)
    } finally {
      setLoadingOlderMessages(false)
    }
  }

  function showMessageMenu(message, event) {
    if (event?.type === 'contextmenu') event.preventDefault()
    setMessageMenu(message)
  }

  function clearMessageMenu() {
    window.clearTimeout(longPressTimerRef.current)
    longPressTimerRef.current = null
    setMessageMenu(null)
  }

  async function jumpToMessage(messageId) {
    if (!messageId) return
    const conversationId = activeId
    const visible = messagesRef.current.find((message) => message.id === messageId)
    if (visible) {
      document.getElementById(`message-${messageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    const { data, error } = await supabase.from('messages').select(MESSAGE_SELECT)
      .eq('id', messageId).eq('conversation_id', conversationId)
      .is('deleted_at', null).is('my_deletion', null).maybeSingle()
    if (error) { notify(error.message); return }
    if (!data || activeIdRef.current !== conversationId) {
      notify('The original message is no longer available in this conversation.')
      return
    }
    const [hydrated] = await addSignedAttachmentUrls([data], notify)
    setMessages((current) => current.some((message) => message.id === messageId)
      ? current
      : [...current, hydrated].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id.localeCompare(b.id)))
    requestAnimationFrame(() => document.getElementById(`message-${messageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  }

  async function showMessageInfo(message) {
    setMessageInfo({ message, receipts: [], loading: true })
    const { data, error } = await supabase.from('message_receipts')
      .select('user_id, delivered_at, read_at, profiles:user_id(full_name, username)')
      .eq('message_id', message.id)
    if (error) {
      notify(error.message)
      setMessageInfo(null)
      return
    }
    setMessageInfo({ message, receipts: data || [], loading: false })
  }

  async function copyMessage(message) {
    if (!navigator.clipboard?.writeText) {
      notify('Copying is not available in this browser.')
      return
    }
    try {
      await navigator.clipboard.writeText(message.content)
      notify('Message copied.')
    } catch (error) {
      notify(`Could not copy message: ${error.message}`)
    }
  }

  async function toggleMessagePin(message) {
    const { data: pinned, error } = await supabase.rpc('toggle_message_pin', { target_message: message.id })
    if (error) {
      notify(error.code === 'PGRST202'
        ? 'Apply the chat performance and message-pins SQL migration before using pins.'
        : error.message)
      return
    }
    setMessages((current) => current.map((item) => item.id === message.id
      ? { ...item, is_pinned: pinned, pinned_by: pinned ? session.user.id : null, pinned_at: pinned ? new Date().toISOString() : null }
      : item))
    if (!pinned && pinnedMessage?.id === message.id) setPinnedMessage(null)
    notify(pinned ? 'Message pinned for everyone in this conversation.' : 'Message unpinned.')
  }

  async function deleteMessageForMe(message) {
    const { error } = await supabase.rpc('delete_message_for_me', { target_message: message.id })
    if (error) {
      notify(error.message)
      return
    }
    setMessages((current) => current.filter((item) => item.id !== message.id))
    if (pinnedMessage?.id === message.id) setPinnedMessage(null)
    await loadWorkspace()
    notify('Message deleted for you.')
  }

  async function deleteMessageForEveryone(message) {
    if (message.sender_id !== session.user.id) {
      notify('Only the sender can delete this message for everyone.')
      return
    }
    if (!window.confirm('Delete this message for everyone? This is available for 15 minutes after sending.')) return
    const { error } = await supabase.rpc('delete_message_for_everyone', { target_message: message.id })
    if (error) {
      notify(error.message)
      return
    }
    let attachmentCleanupError = null
    if (message.attachment_path) {
      const { error: storageError } = await supabase.storage.from('chat-files').remove([message.attachment_path])
      attachmentCleanupError = storageError
    }
    setMessages((current) => current.filter((item) => item.id !== message.id))
    if (pinnedMessage?.id === message.id) setPinnedMessage(null)
    await loadWorkspace()
    notify(attachmentCleanupError
      ? `Message deleted, but its attachment could not be removed: ${attachmentCleanupError.message}`
      : 'Message deleted for everyone.')
  }

  async function reportMessage(message) {
    const reason = window.prompt('Why are you reporting this message?')
    if (!reason?.trim()) return
    try {
      const { error } = await supabase.from('message_reports').insert({
        message_id: message.id,
        reason: reason.trim().slice(0, 500),
      })
      if (error) {
        notify(error.code === '23505' ? 'You already reported this message.' : error.message)
        return
      }
      notify('Message reported to the platform team.')
    } catch (error) {
      notify(`Could not report this message: ${error.message}`)
    }
  }

  async function searchConversation() {
    const term = window.prompt('Search in this conversation')
    if (!term?.trim() || !activeId) return
    const conversationId = activeId
    const safeTerm = term.trim().replace(/[\\%_]/g, '\\$&')
    const columns = MESSAGE_SELECT
    const { data: matches, error } = await supabase.from('messages')
      .select(columns).eq('conversation_id', conversationId).is('deleted_at', null).is('my_deletion', null)
      .ilike('content', `%${safeTerm}%`)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1)
    if (error) { notify(error.message); return }
    const match = matches?.[0]
    if (!match) { notify('No matching messages were found.'); return }
    const date = match.created_at
    const beforeQuery = supabase.from('messages').select(columns)
      .eq('conversation_id', conversationId).is('deleted_at', null).is('my_deletion', null)
      .or(`created_at.lt.${date},and(created_at.eq.${date},id.lt.${match.id})`)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(25)
    const afterQuery = supabase.from('messages').select(columns)
      .eq('conversation_id', conversationId).is('deleted_at', null).is('my_deletion', null)
      .or(`created_at.gt.${date},and(created_at.eq.${date},id.gt.${match.id})`)
      .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(25)
    const [{ data: before, error: beforeError }, { data: after, error: afterError }] = await Promise.all([beforeQuery, afterQuery])
    if (beforeError || afterError) { notify(beforeError?.message || afterError.message); return }
    if (activeId !== conversationId) return
    const context = await addSignedAttachmentUrls([...(before || []).reverse(), match, ...(after || [])], notify)
    setMessages(context)
    setHasOlderMessages((before || []).length === 25)
    requestAnimationFrame(() => document.getElementById(`message-${match.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  }

  async function openImageGallery() {
    if (!activeId) return
    const conversationId = activeId
    const { data, error } = await supabase.from('messages')
      .select('id,content,created_at,attachment_url,my_deletion:message_deletions(message_id)')
      .eq('conversation_id', conversationId)
      .eq('type', 'image')
      .is('deleted_at', null)
      .is('my_deletion', null)
      .order('created_at', { ascending: false })
      .limit(100)
    if (error) {
      notify(`Could not load shared images: ${error.message}`)
      return
    }
    if (activeId !== conversationId) return
    const images = await addSignedAttachmentUrls(data || [], notify)
    if (activeId !== conversationId) return
    setGalleryImages(images)
    setShowGallery(true)
  }

  async function openDirect(profileToOpen) {
    const { data, error } = await supabase.rpc('get_or_create_dm', { other_user: profileToOpen.id })
    if (error) { notify(error.message); return }
    setTab('chats')
    setSearchResults([])
    setUserSearch('')
    await loadWorkspace()
    setActiveId(data)
  }

  async function sendFriendRequest(person) {
    const requestExists = friendRequests.some((request) =>
      (request.sender_id === session.user.id && request.receiver_id === person.id) ||
      (request.sender_id === person.id && request.receiver_id === session.user.id)
    )
    if (person.id === session.user.id || friends.some((friend) => friend.id === person.id) || requestExists) return

    setFriendRequestBusy(person.id)
    const { error } = await supabase.from('friend_requests').insert({
      sender_id: session.user.id,
      receiver_id: person.id,
    })
    if (error) {
      notify(error.code === '23505'
        ? 'A request already exists between these accounts.'
        : error.message)
      setFriendRequestBusy(null)
      return
    }
    notify(`Friend request sent to ${person.full_name}.`)
    await loadWorkspace()
    setFriendRequestBusy(null)
  }

  async function respondFriendRequest(request, accept) {
    setFriendRequestBusy(request.id)
    if (accept) {
      const { error } = await supabase.rpc('accept_friend_request', { request_id: request.id })
      if (error) {
        notify(error.message)
        setFriendRequestBusy(null)
        return
      }
      notify(`You and ${request.sender?.full_name || 'this person'} are now friends.`)
    } else {
      const { data, error } = await supabase.from('friend_requests')
        .update({ status: 'rejected' })
        .eq('id', request.id)
        .eq('receiver_id', session.user.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle()
      if (error) {
        notify(error.message)
        setFriendRequestBusy(null)
        return
      }
      if (!data) {
        notify('This friend request is no longer available.')
        setFriendRequestBusy(null)
        return
      }
      notify('Friend request declined.')
    }
    await loadWorkspace()
    setFriendRequestBusy(null)
  }

  async function removeFriend(person) {
    if (!window.confirm(`Unfriend ${person.full_name}? They will be removed from both People lists. Your direct chat and its history will remain.`)) return
    const { error } = await supabase.rpc('remove_friend', { other_user: person.id })
    if (error) { notify(error.message); return }
    notify(`${person.full_name} was removed from your People list. Your chat remains available.`)
    await loadWorkspace()
  }

  async function deleteChat(conversation) {
    const message = conversation.is_group
      ? `Leave "${conversation.name}" and remove it from your chats?`
      : 'Remove this chat from your inbox? This only affects you; the other person keeps their chat history.'
    if (!window.confirm(message)) return

    const { error } = conversation.is_group
      ? await supabase.rpc('leave_group', { group_id: conversation.id })
      : await supabase.from('conversation_members').delete()
        .eq('conversation_id', conversation.id)
        .eq('user_id', session.user.id)
    if (error) { notify(error.message); return }

    setConversations((current) => current.filter((item) => item.id !== conversation.id))
    const nextPins = pinnedConversationIds.filter((id) => id !== conversation.id)
    setPinnedConversationIds(nextPins)
    let resultMessage = conversation.is_group
      ? 'You left the group.'
      : 'Chat removed from your inbox. The other person keeps their history.'
    try {
      localStorage.setItem(`chatter-pinned-${session.user.id}`, JSON.stringify(nextPins))
    } catch (storageError) {
      resultMessage += ` The chat pin could not be cleared: ${storageError.message}`
    }
    if (activeId === conversation.id) {
      setActiveId(null)
      setMessages([])
      setActiveStatus(null)
      setHasOlderMessages(false)
      setShowInfo(false)
    }
    notify(resultMessage)
  }

  async function createGroup(name, members, photoFile, isPublic, description) {
    setBusy(true)
    const { data: conversation, error } = await supabase.from('conversations').insert({
      name: name.trim(),
      description: description.trim(),
      is_group: true,
      is_public: isPublic,
      created_by: session.user.id,
    }).select().single()
    if (error) { notify(error.message); setBusy(false); return }
    const uniqueIds = [...new Set([session.user.id, ...members])]
    const { error: membersError } = await supabase.from('conversation_members').insert(uniqueIds.map((userId) => ({
      conversation_id: conversation.id, user_id: userId, role: userId === session.user.id ? 'admin' : 'member',
    })))
    setBusy(false)
    if (membersError) { notify(membersError.message); return }
    setShowGroup(false)
    await loadWorkspace()
    setActiveId(conversation.id)
    if (photoFile) await uploadGroupAvatar(photoFile, conversation)
    else notify('Your group is ready.')
  }

  async function joinPublicGroup(conversation) {
    setGroupMemberBusy(conversation.id)
    try {
      const { error } = await supabase.rpc('join_public_group', { group_id: conversation.id })
      if (error) {
        notify(error.message)
        return
      }
      await loadWorkspace()
      setTab('chats')
      setActiveId(conversation.id)
      notify(`Joined ${conversation.name}.`)
    } catch (error) {
      notify(`Could not join this group: ${error.message}`)
    } finally {
      setGroupMemberBusy(null)
    }
  }

  async function blockUser(userId) {
    const { error } = await supabase.from('blocked_users').insert({ blocker_id: session.user.id, blocked_id: userId })
    if (error) { notify(error.message); return }
    notify('User blocked. You can manage blocked accounts in settings.')
    setActiveId(null)
    setShowInfo(false)
    await loadWorkspace()
  }

  async function unblockUser(userId) {
    const { error } = await supabase.from('blocked_users').delete().eq('blocker_id', session.user.id).eq('blocked_id', userId)
    if (error) notify(error.message)
    else { notify('User unblocked.'); await loadWorkspace() }
  }

  async function addGroupMember(userId) {
    if (!activeConversation?.is_group || activeConversation.members.find((member) => member.id === session.user.id)?.role !== 'admin') {
      notify('Only group admins can add members.')
      return
    }
    setGroupMemberBusy(userId)
    const { error } = await supabase.from('conversation_members').insert({ conversation_id: activeId, user_id: userId, role: 'member' })
    if (error) notify(error.message)
    else { notify('Member added.'); await loadWorkspace() }
    setGroupMemberBusy(null)
  }

  async function uploadGroupAvatar(file, conversation = activeConversation) {
    if (!file || !conversation?.is_group) return false
    if (!validateAvatarImage(file, notify)) return false
    let dimensions
    try {
      dimensions = await getImageDimensions(file)
    } catch (error) {
      notify(error.message)
      return false
    }
    if (dimensions.width !== dimensions.height || dimensions.width < AVATAR_MIN_SIZE || dimensions.width > AVATAR_MAX_SIZE) {
      notify('Group photos must be square and between 640 × 640 and 1080 × 1080 pixels.')
      return false
    }
    const extension = GROUP_IMAGE_EXTENSIONS[file.type]
    const isAdmin = conversation.created_by === session.user.id ||
      conversation.members?.some((member) => member.id === session.user.id && member.role === 'admin')
    if (!isAdmin) {
      notify('Only group admins can change the group photo.')
      return false
    }
    setGroupAvatarBusy(true)
    const path = `${session.user.id}/groups/${conversation.id}/${crypto.randomUUID()}.${extension}`
    const { error: uploadError } = await supabase.storage.from('avatars').upload(path, file, { contentType: file.type })
    if (uploadError) {
      notify(uploadError.message)
      setGroupAvatarBusy(false)
      return false
    }
    const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(path)
    const { error: updateError } = await supabase.from('conversations')
      .update({ avatar_url: publicUrl }).eq('id', conversation.id)
    if (updateError) {
      const { error: cleanupError } = await supabase.storage.from('avatars').remove([path])
      notify(cleanupError
        ? `${updateError.message} The uploaded photo could not be cleaned up: ${cleanupError.message}`
        : updateError.message)
      setGroupAvatarBusy(false)
      return false
    }
    setConversations((current) => current.map((item) =>
      item.id === conversation.id ? { ...item, avatar_url: publicUrl } : item
    ))
    setGroupAvatarBusy(false)
    notify('Group photo updated.')
    return true
  }

  function chooseGroupAvatar(file) {
    if (!file || !validateAvatarImage(file, notify)) return
    setGroupAvatarCropFile(file)
  }

  async function removeGroupMember(userId) {
    if (userId === session.user.id) {
      const { error } = await supabase.rpc('leave_group', { group_id: activeId })
      if (error) { notify(error.message); return }
      setActiveId(null)
      await loadWorkspace()
      notify('You left the group.')
      return
    }
    const { error } = await supabase.from('conversation_members').delete().eq('conversation_id', activeId).eq('user_id', userId)
    if (error) notify(error.message)
    else { notify('Member removed.'); await loadWorkspace() }
  }

  async function renameGroup(conversation) {
    if (conversation.members.find((member) => member.id === session.user.id)?.role !== 'admin') {
      notify('Only group admins can rename the group.')
      return
    }
    const name = window.prompt('Group name', conversation.name)
    if (!name?.trim()) return
    const { error } = await supabase.from('conversations').update({ name: name.trim() }).eq('id', conversation.id)
    if (error) notify(error.message)
    else { notify('Group name updated.'); await loadWorkspace() }
  }

  async function editGroupDescription(conversation) {
    if (conversation.members.find((member) => member.id === session.user.id)?.role !== 'admin') {
      notify('Only group admins can edit the description.')
      return
    }
    const description = window.prompt('Group description', conversation.description || '')
    if (description === null) return
    const { error } = await supabase.from('conversations').update({ description: description.trim().slice(0, 300) }).eq('id', conversation.id)
    if (error) notify(error.message)
    else { notify('Group description updated.'); await loadWorkspace() }
  }

  async function promoteGroupMember(userId) {
    if (activeConversation?.members.find((member) => member.id === session.user.id)?.role !== 'admin') {
      notify('Only group admins can change member roles.')
      return
    }
    const { error } = await supabase.from('conversation_members').update({ role: 'admin' })
      .eq('conversation_id', activeId).eq('user_id', userId)
    if (error) notify(error.message)
    else { notify('Group admin added.'); await loadWorkspace() }
  }

  async function deleteGroup(conversation) {
    if (conversation.created_by !== session.user.id ||
      conversation.members.find((member) => member.id === session.user.id)?.role !== 'admin') {
      notify('Only the group creator can delete this group.')
      return
    }
    if (!window.confirm(`Delete "${conversation.name}" and its messages for everyone?`)) return
    const { error } = await supabase.from('conversations').delete().eq('id', conversation.id)
    if (error) notify(error.message)
    else { setActiveId(null); setShowInfo(false); notify('Group deleted.'); await loadWorkspace() }
  }

  async function sendMessage(event) {
    event?.preventDefault()
    const content = draft.trim()
    if (!content || !activeId || busy) return
    const conversationId = activeId
    const messageId = crypto.randomUUID()
    const createdAt = new Date().toISOString()
    const previousConversation = conversations.find((conversation) => conversation.id === conversationId)
    const optimisticMessage = {
      id: messageId,
      conversation_id: conversationId,
      sender_id: session.user.id,
      content,
      type: 'text',
      reply_to: replyTo?.id || null,
      created_at: createdAt,
      profiles: profile,
      message_reactions: [],
      message_receipts: [],
      sendStatus: 'sending',
    }
    if (activeIdRef.current === conversationId) {
      setMessages((current) => [...current, optimisticMessage])
    }
    setConversations((current) => current.map((conversation) => conversation.id === conversationId
      ? { ...conversation, last_message: optimisticMessage, updated_at: createdAt }
      : conversation).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)))
    setBusy(true)
    try {
      const { error } = await supabase.from('messages').insert({
        id: messageId,
        conversation_id: conversationId,
        sender_id: session.user.id,
        content,
        type: 'text',
        reply_to: replyTo?.id || null,
        created_at: createdAt,
      })
      if (error) throw error
      setDraft((current) => current === content ? '' : current)
      setReplyTo(null)
      setShowEmoji(false)
      setMessages((current) => current.map((message) => message.id === messageId
        ? { ...message, sendStatus: 'sent' }
        : message))
    } catch (error) {
      setMessages((current) => current.map((message) => message.id === messageId
        ? { ...message, sendStatus: 'failed' }
        : message))
      setConversations((current) => current.map((conversation) => {
        if (conversation.id !== conversationId || conversation.last_message?.id !== messageId) return conversation
        return {
          ...conversation,
          last_message: previousConversation?.last_message || null,
          updated_at: previousConversation?.updated_at || conversation.updated_at,
        }
      }))
      notify(error.message || 'Message could not be sent. Tap retry to try again.')
    } finally {
      setBusy(false)
    }
  }

  async function retryMessage(message) {
    if (busy || message.sender_id !== session.user.id || message.sendStatus !== 'failed') return
    setBusy(true)
    setMessages((current) => current.map((item) => item.id === message.id ? { ...item, sendStatus: 'sending' } : item))
    const { error } = await supabase.from('messages').upsert({
      id: message.id,
      conversation_id: message.conversation_id,
      sender_id: message.sender_id,
      content: message.content,
      type: message.type,
      attachment_url: message.attachment_path || null,
      reply_to: message.reply_to || null,
      created_at: message.created_at,
    }, { onConflict: 'id', ignoreDuplicates: true })
    setBusy(false)
    if (error) {
      setMessages((current) => current.map((item) => item.id === message.id ? { ...item, sendStatus: 'failed' } : item))
      notify(`Could not resend message: ${error.message}`)
      return
    }
    setMessages((current) => current.map((item) => item.id === message.id ? { ...item, sendStatus: 'sent' } : item))
  }

  async function uploadFile(file) {
    if (!file || !activeId) return false
    const uploadMimeType = file.type.split(';', 1)[0].trim().toLowerCase()
    const allowed = new Set([
      'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime',
      'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav', 'application/pdf', 'text/plain', 'text/csv',
    ]).has(uploadMimeType)
    if (!allowed) { notify('This file type is not supported.'); return false }
    if (file.size > 25 * 1024 * 1024) { notify('Files must be 25 MB or smaller.'); return false }
    const conversationId = activeId
    const messageId = crypto.randomUUID()
    const createdAt = new Date().toISOString()
    const previousConversation = conversations.find((conversation) => conversation.id === conversationId)
    let optimisticMessage = null
    setBusy(true)
    try {
      const path = `${session.user.id}/${conversationId}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, '_')}`
      const { error: storageError } = await supabase.storage.from('chat-files').upload(path, file, { upsert: false, contentType: uploadMimeType })
      if (storageError) throw storageError
      const kind = uploadMimeType.startsWith('image/') ? 'image' : uploadMimeType.startsWith('video/') ? 'video' : uploadMimeType.startsWith('audio/') ? 'audio' : 'file'
      const [signedMessage] = await addSignedAttachmentUrls([{
        id: messageId,
        conversation_id: conversationId,
        sender_id: session.user.id,
        content: file.name,
        type: kind,
        attachment_url: path,
        created_at: createdAt,
        profiles: profile,
        message_reactions: [],
        message_receipts: [],
        sendStatus: 'sending',
      }], notify)
      optimisticMessage = { ...signedMessage, sendStatus: 'sending' }
      if (activeIdRef.current === conversationId) setMessages((current) => [...current, optimisticMessage])
      setConversations((current) => current.map((conversation) => conversation.id === conversationId
        ? { ...conversation, last_message: optimisticMessage, updated_at: createdAt }
        : conversation).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)))
      const { error } = await supabase.from('messages').insert({
        id: messageId,
        conversation_id: conversationId,
        sender_id: session.user.id,
        content: file.name,
        type: kind,
        attachment_url: path,
        created_at: createdAt,
      })
      if (error) throw error
      setMessages((current) => current.map((message) => message.id === messageId ? { ...message, sendStatus: 'sent' } : message))
      setShowAttach(false)
      return true
    } catch (error) {
      if (optimisticMessage) {
        setMessages((current) => current.map((message) => message.id === messageId ? { ...message, sendStatus: 'failed' } : message))
        setConversations((current) => current.map((conversation) => {
          if (conversation.id !== conversationId || conversation.last_message?.id !== messageId) return conversation
          return {
            ...conversation,
            last_message: previousConversation?.last_message || null,
            updated_at: previousConversation?.updated_at || conversation.updated_at,
          }
        }))
      }
      notify(error.message || 'The attachment could not be sent.')
      return false
    } finally {
      setBusy(false)
    }
  }

  function discardVoiceRecording() {
    discardVoiceRecordingRef.current = true
    window.clearInterval(recordingTimerRef.current)
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    else streamRef.current?.getTracks().forEach((track) => track.stop())
    setRecording(false)
    setRecordingSeconds(0)
  }

  async function toggleVoiceRecording() {
    if (recording) {
      recorderRef.current?.stop()
      setRecording(false)
      window.clearInterval(recordingTimerRef.current)
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      notify('Voice recording is not supported in this browser.')
      return
    }
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mimeType = ['audio/webm', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      const chunks = []
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
      recorder.onstop = () => {
        const recordingType = recorder.mimeType || mimeType || chunks[0]?.type || 'audio/webm'
        const extension = recordingType.includes('mp4') ? 'm4a' : recordingType.includes('ogg') ? 'ogg' : 'webm'
        const voiceNote = new window.File(chunks, `voice-message-${Date.now()}.${extension}`, { type: recordingType })
        if (!discardVoiceRecordingRef.current) {
          if (voiceNote.size) setRecordedVoice(voiceNote)
          else notify('No audio was captured. Check microphone permission and try again.')
        }
        discardVoiceRecordingRef.current = false
        setRecording(false)
        setRecordingSeconds(0)
        window.clearInterval(recordingTimerRef.current)
        stream.getTracks().forEach((track) => track.stop())
        streamRef.current = null
        recorderRef.current = null
      }
      streamRef.current = stream
      recorderRef.current = recorder
      discardVoiceRecordingRef.current = false
      recordingStartedAtRef.current = Date.now()
      recorder.start()
      setRecording(true)
      setRecordedVoice(null)
      setRecordingSeconds(0)
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.floor((Date.now() - recordingStartedAtRef.current) / 1000))
      }, 1000)
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      recorderRef.current = null
      window.clearInterval(recordingTimerRef.current)
      notify(error.message || 'Microphone access was not granted.')
    }
  }

  async function sendRecordedVoice() {
    if (!recordedVoice || voiceSending || busy) return
    setVoiceSending(true)
    try {
      const sent = await uploadFile(recordedVoice)
      if (sent) setRecordedVoice(null)
    } finally {
      setVoiceSending(false)
    }
  }

  async function reactTo(message, emoji) {
    const ownReaction = message.message_reactions?.find((reaction) => reaction.user_id === session.user.id)
    const previousReactions = message.message_reactions || []
    const removeReaction = ownReaction?.emoji === emoji
    const nextReactions = removeReaction
      ? previousReactions.filter((reaction) => reaction.id !== ownReaction.id)
      : ownReaction
        ? previousReactions.map((reaction) => reaction.id === ownReaction.id ? { ...reaction, emoji } : reaction)
        : [...previousReactions, { id: `pending-${message.id}-${session.user.id}`, message_id: message.id, user_id: session.user.id, emoji }]
    setMessages((current) => current.map((item) => item.id === message.id
      ? { ...item, message_reactions: nextReactions }
      : item))
    const result = removeReaction
      ? await supabase.from('message_reactions').delete().eq('id', ownReaction.id)
      : ownReaction
        ? await supabase.from('message_reactions').update({ emoji }).eq('id', ownReaction.id)
        : await supabase.from('message_reactions').insert({ message_id: message.id, user_id: session.user.id, emoji })
    if (result.error) {
      setMessages((current) => current.map((item) => item.id === message.id
        ? { ...item, message_reactions: previousReactions }
        : item))
      notify(result.error.message)
      return
    }
    if (messageMenu?.id === message.id) clearMessageMenu()
    const { data, error } = await supabase.from('messages')
      .select(MESSAGE_SELECT).is('my_deletion', null)
      .eq('id', message.id).single()
    if (error) { notify(error.message); return }
    const [updatedMessage] = await addSignedAttachmentUrls([data], notify)
    setMessages((current) => current.map((item) => item.id === message.id ? updatedMessage : item))
  }

  async function editMessage(message) {
    const edited = window.prompt('Edit message', message.content)
    if (!edited?.trim()) return
    const { error } = await supabase.from('messages').update({ content: edited.trim(), edited_at: new Date().toISOString() }).eq('id', message.id)
    if (error) notify(error.message)
  }

  async function forwardMessage(message) {
    setForwardTargets([])
    forwardMessageIdsRef.current.clear()
    setForwardingMessage(message)
    clearMessageMenu()
  }

  async function submitForwardMessage() {
    if (!forwardingMessage || !forwardTargets.length || forwardBusy) return
    const source = forwardingMessage
    const targets = conversations.filter((conversation) => forwardTargets.includes(conversation.id))
    setForwardBusy(true)
    try {
      for (const conversation of targets) {
        let forwardedId = forwardMessageIdsRef.current.get(conversation.id)
        if (!forwardedId) {
          forwardedId = crypto.randomUUID()
          forwardMessageIdsRef.current.set(conversation.id, forwardedId)
        }
        const { data: existing, error: existingError } = await supabase.from('messages')
          .select('id').eq('id', forwardedId).maybeSingle()
        if (existingError) throw existingError
        if (existing) continue
        let attachmentPath = null
        if (source.attachment_path) {
          const { data: file, error: downloadError } = await supabase.storage.from('chat-files').download(source.attachment_path)
          if (downloadError) throw downloadError
          const filename = source.attachment_path.split('/').at(-1)?.replace(/[^\w.-]/g, '_') || crypto.randomUUID()
          attachmentPath = `${session.user.id}/${conversation.id}/${forwardedId}-${filename}`
          const { error: uploadError } = await supabase.storage.from('chat-files').upload(attachmentPath, file, { upsert: true })
          if (uploadError) throw uploadError
        }
        const { error } = await supabase.from('messages').insert({
          id: forwardedId,
          conversation_id: conversation.id,
          sender_id: session.user.id,
          content: source.content,
          type: source.type,
          attachment_url: attachmentPath,
          forwarded_from: source.forwarded_from || source.id,
          forwarded_sender_name: source.forwarded_sender_name || source.profiles?.full_name || source.profiles?.username || 'a Pingr user',
        })
        if (error) throw error
      }
      setForwardingMessage(null)
      setForwardTargets([])
      forwardMessageIdsRef.current.clear()
      notify(`Message forwarded to ${targets.length} ${targets.length === 1 ? 'conversation' : 'conversations'}.`)
      await loadWorkspace()
    } catch (error) {
      notify(`Could not forward the message: ${error.message}`)
    } finally {
      setForwardBusy(false)
    }
  }

  async function signOut() {
    const userId = session?.user?.id
    try {
      if (isNativeAndroidApp()) {
        const token = pushTokenRef.current || getStoredPushToken(userId) || window.AnveshanAndroid.getFcmToken?.() || ''
        if (userId && (token || getStoredPushState(userId) === 'active')) {
          setStoredPushState(userId, 'signed_out')
        }
        if (token) {
          const { error } = await supabase.functions.invoke('manage-push-subscription', {
            body: { action: 'remove', token },
          })
          if (error) {
            notify(`Could not remove this device's push subscription: ${await getEdgeFunctionErrorMessage(error, error.message)}`)
          }
        }
        try { window.AnveshanAndroid.disablePush?.(userId || '') } catch { /* ignore */ }
        setStoredPushToken(userId, '')
        updatePushToken('')
      } else if (isDesktopApp()) {
        if (userId && getStoredPushState(userId) === 'active') {
          setStoredPushState(userId, 'signed_out')
        }
        try { window.anveshanDesktop.setPushEnabled?.(userId || '', false) } catch { /* ignore */ }
        setStoredPushToken(userId, '')
        updatePushToken('')
      } else {
        const registration = await getExistingPushRegistration()
        let token = pushTokenRef.current || getStoredPushToken(userId)
        if (!token && registration) {
          token = await getExistingSubscriptionToken(registration)
        }
        if (userId && (token || getStoredPushState(userId) === 'active')) {
          setStoredPushState(userId, 'signed_out')
        }
        if (token && token !== 'desktop-electron') {
          const { error } = await supabase.functions.invoke('manage-push-subscription', {
            body: { action: 'remove', token },
          })
          if (error) {
            notify(`Could not remove this device's push subscription: ${await getEdgeFunctionErrorMessage(error, error.message)}`)
          }
        }
        await revokeLocalBrowserPush(registration)
        setStoredPushToken(userId, '')
        updatePushToken('')
      }
    } catch (error) {
      notify(`Could not clean up this device's push subscription: ${error.message}`)
    }
    const { error } = await supabase.auth.signOut()
    if (error) notify(error.message)
    else {
      setProfile(null)
      setConversations([])
      setMessages([])
      setNotifications([])
      notificationIdsRef.current.clear()
      notificationReadStateRef.current.clear()
      setUnreadNotificationsCount(0)
      setHasOlderNotifications(false)
      notificationPreferencesRef.current = DEFAULT_NOTIFICATION_PREFERENCES
      setNotificationPreferences(DEFAULT_NOTIFICATION_PREFERENCES)
    }
  }

  async function deleteAccount() {
    const confirmed = window.prompt('This permanently deletes your account and chats. Type DELETE to confirm.')
    if (confirmed !== 'DELETE') return
    const { error } = await supabase.functions.invoke('delete-account', { body: { confirm: true } })
    if (error) { notify(error.message); return }
    await supabase.auth.signOut({ scope: 'local' })
    notify('Your account has been deleted.')
  }

  async function saveSettings(updates) {
    const { data, error } = await supabase.from('profiles').update(updates).eq('id', session.user.id)
      .select('id,user_id,username,full_name,bio,avatar_url,discoverable,show_online_status,show_last_seen,created_at').single()
    if (error) { notify(error.message); return false }
    setProfile(data)
    await loadWorkspace()
    return true
  }

  const settingsProps = {
    profile,
    email: session?.user?.email,
    blockedUsers,
    onUnblock: unblockUser,
    onDeleteAccount: deleteAccount,
    onClose: closeSettingsPage,
    onSignOut: signOut,
    onSave: saveSettings,
    theme,
    setTheme,
    notify,
    notificationPreferences,
    thisDevicePushEnabled: Boolean(
      notificationPreferences.browser_push_enabled &&
      notificationPermission === 'granted' &&
      pushToken
    ),
    pushToggleBusy,
    pushSupported: isBrowserPushSupported(),
    notificationPermission,
    onSaveNotificationPreferences: saveNotificationPreferences,
    onSetBrowserPushEnabled: setBrowserPushEnabled,
    onDisableAllPushDevices: disableAllPushDevices,
    onLoadPushDevices: loadPushDevices,
    onRemovePushDevice: removePushDevice,
    enableNotificationSound,
    conversations,
  }

  if (!supabase) return <div className="setup-screen"><div className="setup-card"><div className="brand"><BrandWordmark /></div><h1>Almost there.</h1><p>Set the Supabase project URL and anon key below. For local development, add them to <code>.env</code>; for Cloudflare Pages, add them as build environment variables in the Pages project settings.</p><pre>VITE_SUPABASE_URL=https://…supabase.co{'\n'}VITE_SUPABASE_ANON_KEY=…</pre><p>Vite embeds these values at build time, so rebuild or redeploy after changing them. See <a href="./README.md">README.md</a> for deployment and database setup.</p></div></div>
  if (initializing) return <div className="loading-screen"><BrandMark className="loading-brand-mark" /><span className="spinner spinner-large" /><span>Getting things ready…</span></div>
  if (passwordRecovery) return <PasswordRecoveryScreen onComplete={() => setPasswordRecovery(false)} />
  if (!session) return <AuthScreen onAuthenticated={setSession} />
  if (databaseSetupRequired) return <div className="setup-screen"><div className="setup-card">
    <div className="brand"><BrandWordmark /></div>
    <h1>Connect your database.</h1>
    <p>Authentication is working, but Pingr’s database tables are missing from this Supabase project. Messaging and profiles need the schema installed first.</p>
    <ol className="database-setup-steps">
      <li>Open your Supabase project and go to <strong>SQL Editor</strong>.</li>
      <li>Open <code>supabase/schema.sql</code> in this project, copy its contents, and run them in SQL Editor.</li>
      <li>Return here and retry. The schema creates the tables, security policies, realtime setup, and storage buckets.</li>
    </ol>
    <div className="database-setup-actions">
      <button className="primary-button" onClick={loadWorkspace}>Retry database connection</button>
      <button className="subtle-button" onClick={signOut}>Sign out</button>
    </div>
    <p className="database-setup-note">Run the SQL with a Supabase project owner account. Never put a service-role key in the website.</p>
  </div></div>
  if (showSettings) return <>
    <SettingsModal {...settingsProps} standalone />
    <CallOverlay
      call={calling.call}
      quality={calling.quality}
      onAccept={calling.acceptCall}
      onDecline={calling.declineCall}
      onEnd={calling.endCall}
      onToggleMicrophone={calling.toggleMicrophone}
      onToggleCamera={calling.toggleCamera}
      onSwitchCamera={calling.switchCamera}
      onConfirmSafetyCode={calling.confirmSafetyCode}
    />
  </>

  const startTyping = () => typingChannel.current?.send({ type: 'broadcast', event: 'typing', payload: { userId: session.user.id, isTyping: true } })
  const unreadTotal = conversations.reduce((sum, conversation) => sum + conversation.unread, 0)
  const unreadNotificationCount = notificationPreferences.in_app_enabled ? unreadNotificationsCount : 0
  const appClass = `app-shell ${activeConversation ? 'conversation-open' : ''} ${sidebarCollapsed ? 'sidebar-is-collapsed' : ''}`
  const inboxConversations = filteredConversations.filter((conversation) => !conversation.archived_at)
  const archivedConversations = filteredConversations.filter((conversation) => Boolean(conversation.archived_at))
  const pinnedConversations = inboxConversations.filter((conversation) => pinnedConversationIds.includes(conversation.id))
  const recentConversations = inboxConversations.filter((conversation) => !pinnedConversationIds.includes(conversation.id))
  const groupConversations = inboxConversations.filter((conversation) => conversation.is_group)
  const joinedGroupIds = new Set(conversations.filter((conversation) => conversation.is_group).map((conversation) => conversation.id))
  const visiblePublicGroups = publicGroups.filter((group) =>
    !joinedGroupIds.has(group.id) && group.name.toLowerCase().includes(query.toLowerCase())
  )

  function togglePinnedConversation(conversationId) {
    const nextPins = pinnedConversationIds.includes(conversationId)
      ? pinnedConversationIds.filter((id) => id !== conversationId)
      : [conversationId, ...pinnedConversationIds]
    try {
      localStorage.setItem(`chatter-pinned-${session.user.id}`, JSON.stringify(nextPins))
      setPinnedConversationIds(nextPins)
    } catch (error) {
      notify(`Could not save pinned chats: ${error.message}`)
    }
  }

  async function toggleConversationArchive(conversation) {
    if (archiveBusyId) return
    const archivedAt = conversation.archived_at ? null : new Date().toISOString()
    setArchiveBusyId(conversation.id)
    try {
      const { data, error } = await supabase.from('conversation_members')
        .update({ archived_at: archivedAt })
        .eq('conversation_id', conversation.id)
        .eq('user_id', session.user.id)
        .select('conversation_id')
        .maybeSingle()
      if (error) {
        notify(`Could not ${archivedAt ? 'archive' : 'restore'} this chat: ${error.message}`)
        return
      }
      if (!data) {
        notify('This chat is no longer available in your inbox.')
        return
      }
      setConversations((current) => current.map((item) =>
        item.id === conversation.id ? { ...item, archived_at: archivedAt } : item
      ))
      notify(archivedAt ? 'Chat archived.' : 'Chat restored to your inbox.')
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      notify(`Could not ${archivedAt ? 'archive' : 'restore'} this chat: ${detail}`)
    } finally {
      setArchiveBusyId(null)
    }
  }

  function renderConversationRow(conversation) {
    const person = conversation.members?.find((member) => member.id !== session.user.id)
    const selected = activeId === conversation.id
    const isPinned = pinnedConversationIds.includes(conversation.id)
    return <div className="conversation-entry" key={conversation.id}>
      <button className={`conversation-row ${selected ? 'conversation-selected' : ''}`} onClick={() => { setActiveId(conversation.id); setShowMobileMenu(false) }}>
        {conversation.is_group
          ? <GroupAvatar conversation={conversation} />
          : <Avatar profile={person} online={person?.is_online} size="large" className="recent-chat-avatar" />}
        <span className="conversation-copy">
          <span className="conversation-title">{conversation.is_group ? conversation.name : person?.full_name || person?.username || 'Unknown user'}</span>
          <span className="conversation-preview">{conversation.last_message?.sender_id === session.user.id ? 'You: ' : ''}{conversation.last_message?.content || (conversation.is_group ? 'Group conversation' : 'Say hello 👋')}</span>
        </span>
        <span className="conversation-meta"><time>{formatTime(conversation.last_message?.created_at || conversation.updated_at)}</time>{conversation.unread > 0 && <i className="unread-count">{conversation.unread}</i>}</span>
      </button>
      <button type="button" className="conversation-archive" aria-label={conversation.archived_at ? 'Restore chat' : 'Archive chat'} title={conversation.archived_at ? 'Restore chat' : 'Archive chat'} disabled={Boolean(archiveBusyId)} onClick={() => toggleConversationArchive(conversation)}>
        {conversation.archived_at ? <ArchiveRestore size={15} /> : <Archive size={15} />}
      </button>
      <button type="button" className={`conversation-pin ${isPinned ? 'conversation-pin-active' : ''}`} aria-label={isPinned ? 'Unpin chat' : 'Pin chat'} aria-pressed={isPinned} title={isPinned ? 'Unpin chat' : 'Pin chat'} onClick={() => togglePinnedConversation(conversation.id)}>
        <Pin size={15} />
      </button>
      <button type="button" className="conversation-delete" aria-label={conversation.is_group ? 'Leave group and remove chat' : 'Delete chat for me'} title={conversation.is_group ? 'Leave group and remove chat' : 'Delete chat for me'} onClick={() => deleteChat(conversation)}>
        <Trash2 size={15} />
      </button>
    </div>
  }

  function handlePullTouchStart(event) {
    if (!window.matchMedia('(max-width: 700px)').matches || event.currentTarget.scrollTop > 0) return
    const touch = event.touches[0]
    if (touch) pullGestureRef.current = { startY: touch.clientY, target: event.currentTarget, progress: 0 }
  }

  function handlePullTouchMove(event) {
    const gesture = pullGestureRef.current
    if (!gesture || gesture.target !== event.currentTarget) return
    if (event.currentTarget.scrollTop > 0) {
      cancelPullGesture()
      return
    }
    const touch = event.touches[0]
    if (!touch) return
    const delta = touch.clientY - gesture.startY
    if (delta <= 0) {
      cancelPullGesture()
      return
    }
    const progress = Math.min(1, Math.max(0, delta / 72))
    gesture.progress = progress
    setPullRefreshProgress(Math.round(progress * 10) / 10)
  }

  function handlePullTouchEnd(event) {
    const gesture = pullGestureRef.current
    if (!gesture || gesture.target !== event.currentTarget) return
    pullGestureRef.current = null
    setPullRefreshProgress(0)
    if (gesture.progress < 1 || event.currentTarget.scrollTop > 0) return
    window.location.reload()
  }

  function cancelPullGesture() {
    pullGestureRef.current = null
    setPullRefreshProgress(0)
  }

  function renderPullRefreshIndicator() {
    const visible = pullRefreshProgress > 0
    const label = pullRefreshProgress >= 1 ? 'Release to reload' : 'Pull to reload'
    return <div className={`pull-refresh-indicator ${visible ? 'pull-refresh-visible' : ''}`} role="status" aria-live="polite">
      <RefreshCw size={14} style={{ transform: `rotate(${pullRefreshProgress * 180}deg)` }} />
      <span>{label}</span>
    </div>
  }

  return (
    <main className={appClass}>
      <aside className={`sidebar ${showMobileMenu ? 'mobile-menu-open' : ''} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
        <header className="sidebar-header">
          <div className="brand"><BrandMark className="brand-mark-compact" /><BrandWordmark className="brand-wordmark-expanded" /></div>
          <div className="header-actions" ref={notificationPanelRef}>
            <button className="icon-button sidebar-collapsed-search" aria-label="Find teammates" title="Find teammates" onClick={() => { setTab('search'); setUserSearch('') }}><Search size={18} /></button>
            <button className="icon-button" aria-label={`Notifications${unreadNotificationCount ? `, ${unreadNotificationCount} unread` : ''}`} aria-expanded={showNotificationPanel} aria-controls="notification-popover" onClick={() => setShowNotificationPanel((open) => !open)}><Bell size={18} />{unreadNotificationCount > 0 && <span className="notification-count-badge">{unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}</span>}</button>
            {showNotificationPanel && <section className="notification-popover" id="notification-popover" role="dialog" aria-label="Recent notifications">
              <header><strong>Notifications</strong>{unreadNotificationCount > 0 && <button className="notification-text-action" onClick={markAllNotificationsRead}>Mark all read</button>}</header>
              {!notificationPreferences.in_app_enabled
                ? <div className="notification-popover-empty"><Bell size={20} /><strong>In-app notifications are off</strong><small>Turn them on in Settings to see activity.</small></div>
                : notifications.length
                  ? <div className="notification-popover-list">{notifications.slice(0, 5).map((notification) => <div className={`notification-popover-row ${notification.read_at ? '' : 'activity-row-unread'}`} key={notification.id}>
                    <button className="notification-popover-item" onClick={() => { setShowNotificationPanel(false); void openNotification(notification) }}>
                      <strong>{notification.title || 'Pingr update'}</strong>
                      <small>{getNotificationBody(notification, notificationPreferences.show_preview)}</small>
                      <time dateTime={notification.created_at}>{formatNotificationTime(notification.created_at)}</time>
                    </button>
                    {!notification.read_at && <span className="activity-unread-indicator" aria-label="Unread" />}
                    <button className="icon-button notification-delete-button" onClick={() => deleteNotification(notification.id)} title="Delete notification" aria-label={`Delete notification: ${notification.title || notification.type}`}><Trash2 size={14} /></button>
                  </div>)}</div>
                  : <div className="notification-popover-empty"><Bell size={20} /><strong>You're all caught up</strong><small>Your latest activity will show up here.</small></div>}
              <footer><button onClick={() => { setShowNotificationPanel(false); setTab('notifications') }}>View notification history</button></footer>
            </section>}
            <button className="icon-button" aria-label="Settings" onClick={openSettingsPage}><Settings size={18} /></button>
          </div>
        </header>
        <div className="workspace-switcher">
          <span className="workspace-mark">W</span>
          <span><strong>My workspace</strong><small>Team messaging</small></span>
        </div>
        <form className="search-box" onSubmit={(event) => { setTab('search'); setUserSearch(query); searchUsers(event, query) }}>
          <Search size={17} /><input placeholder="Search messages or people" value={query} onChange={(event) => setQuery(event.target.value)} />
          {query && <button type="button" className="clear-search" onClick={() => setQuery('')}><X size={14} /></button>}
        </form>
        <nav className="main-nav" aria-label="Main navigation">
          <button title="Messages" className={tab === 'chats' ? 'nav-item selected' : 'nav-item'} onClick={() => setTab('chats')}><MessageCircle size={18} /><span className="nav-label">Messages</span>{unreadTotal > 0 && <span className="nav-badge">{unreadTotal}</span>}</button>
          <button title="People" className={tab === 'contacts' ? 'nav-item selected' : 'nav-item'} onClick={() => setTab('contacts')}><UserRound size={18} /><span className="nav-label">People</span><span className="nav-count">{friends.length}</span></button>
          <button title="Groups" className={tab === 'groups' ? 'nav-item selected' : 'nav-item'} onClick={() => setTab('groups')}><Users size={18} /><span className="nav-label">Groups</span></button>
          <button title="Archived chats" className={tab === 'archived' ? 'nav-item selected' : 'nav-item'} onClick={() => setTab('archived')}><Archive size={18} /><span className="nav-label">Archived</span>{archivedConversations.length > 0 && <span className="nav-count">{archivedConversations.length}</span>}</button>
          {isPlatformAdmin && <button title="Admin console" className={tab === 'admin' ? 'nav-item selected' : 'nav-item'} onClick={() => { setActiveId(null); setShowInfo(false); setTab('admin'); setShowMobileMenu(false) }}><ShieldCheck size={18} /><span className="nav-label">Admin</span></button>}
        </nav>
        <div className="list-heading"><span>{tab === 'admin' ? 'ADMIN CONSOLE' : tab === 'chats' ? 'CHATS' : tab === 'archived' ? 'ARCHIVED CHATS' : tab === 'groups' ? 'GROUPS' : tab === 'contacts' ? 'PEOPLE' : tab === 'search' ? 'FIND TEAMMATES' : tab === 'notifications' ? 'NOTIFICATIONS' : 'CHATS'}</span>{(tab === 'chats' || tab === 'groups') && <button className="icon-button small-icon" onClick={() => setShowGroup(true)} title="Create a group"><Plus size={17} /></button>}{tab === 'notifications' && <div className="notification-list-actions">{unreadNotificationCount > 0 && <button className="notification-text-action" onClick={markAllNotificationsRead}>Mark all read</button>}{notifications.length > 0 && <button className="icon-button small-icon notification-clear-button" onClick={clearNotifications} title="Delete all notifications" aria-label="Delete all notifications"><Trash2 size={15} /></button>}</div>}<button className="icon-button small-icon sidebar-collapse-toggle" aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={sidebarCollapsed} onClick={toggleSidebar}><Menu size={17} /></button></div>
        <div className="sidebar-list" onTouchStart={handlePullTouchStart} onTouchMove={handlePullTouchMove} onTouchEnd={handlePullTouchEnd} onTouchCancel={cancelPullGesture}>
          {renderPullRefreshIndicator()}
          {tab === 'chats' && (inboxConversations.length ? <>
            {pinnedConversations.length > 0 && <section className="chat-list-section">
              <h3 className="chat-list-section-heading"><Pin size={13} />Pinned</h3>
              {pinnedConversations.map(renderConversationRow)}
            </section>}
            <section className="chat-list-section">
              <h3 className="chat-list-section-heading">Recent chats</h3>
              {recentConversations.length
                ? recentConversations.map(renderConversationRow)
                : <div className="pinned-only-note">All conversations are pinned.</div>}
            </section>
          </> : <div className="empty-sidebar"><div className="empty-icon"><MessageCircle size={20} /></div><strong>{query ? 'No conversations found' : 'A quiet inbox'}</strong><span>{query ? 'Try another search.' : 'Find someone and start chatting.'}</span><button className="text-button" onClick={() => setTab('search')}>Find people <ArrowUpRight size={14} /></button></div>)}
          {tab === 'archived' && (archivedConversations.length
            ? <section className="chat-list-section">{archivedConversations.map(renderConversationRow)}</section>
            : <div className="empty-sidebar"><div className="empty-icon"><Archive size={20} /></div><strong>{query ? 'No archived chats found' : 'No archived chats'}</strong><span>{query ? 'Try another search.' : 'Chats you archive will be kept here until you restore them.'}</span></div>)}
          {tab === 'groups' && <>
            {groupConversations.length > 0 && <section className="chat-list-section">
              <h3 className="chat-list-section-heading"><Users size={13} />Your groups</h3>
              {groupConversations.map(renderConversationRow)}
            </section>}
            {visiblePublicGroups.length > 0 && <section className="public-groups-section">
              <h3 className="people-section-heading">DISCOVER PUBLIC GROUPS</h3>
              {visiblePublicGroups.map((group) => <div className="public-group-row" key={group.id}>
                <GroupAvatar conversation={group} />
                <span className="contact-copy"><strong>{group.name}</strong><small>{group.description || 'Open to everyone'} · Public</small></span>
                <button className="primary-button" disabled={groupMemberBusy === group.id} onClick={() => joinPublicGroup(group)}>{groupMemberBusy === group.id ? '…' : 'Join'}</button>
              </div>)}
            </section>}
            {!groupConversations.length && !visiblePublicGroups.length && <div className="empty-sidebar"><div className="empty-icon"><Users size={20} /></div><strong>{query ? 'No groups found' : 'No groups yet'}</strong><span>{query ? 'Try another search.' : 'Create a private group or discover public groups.'}</span><button className="text-button" onClick={() => setShowGroup(true)}>Create a group <Plus size={14} /></button></div>}
          </>}
          {tab === 'contacts' && <>
            {friendRequests.some((request) => request.status === 'pending' && request.receiver_id === session.user.id) && <section className="people-request-section">
              <h3 className="people-section-heading">Friend requests</h3>
              {friendRequests.filter((request) => request.status === 'pending' && request.receiver_id === session.user.id).map((request) => <div className="people-request-row" key={request.id}>
                <Avatar profile={request.sender} />
                <span className="contact-copy"><strong>{request.sender?.full_name || 'Pingr user'}</strong><small>@{request.sender?.username || 'unknown'}</small></span>
                <div className="people-request-actions">
                  <button className="primary-button" disabled={Boolean(friendRequestBusy)} onClick={() => respondFriendRequest(request, true)}>{friendRequestBusy === request.id ? '…' : 'Accept'}</button>
                  <button className="subtle-button" disabled={Boolean(friendRequestBusy)} onClick={() => respondFriendRequest(request, false)}>Reject</button>
                </div>
              </div>)}
            </section>}
            {friendRequests.some((request) => request.status === 'pending' && request.sender_id === session.user.id) && <section className="people-request-section">
              <h3 className="people-section-heading">Sent requests</h3>
              {friendRequests.filter((request) => request.status === 'pending' && request.sender_id === session.user.id).map((request) => <div className="people-request-row" key={request.id}>
                <Avatar profile={request.receiver} />
                <span className="contact-copy"><strong>{request.receiver?.full_name || 'Pingr user'}</strong><small>@{request.receiver?.username || 'unknown'} · Waiting for a response</small></span>
              </div>)}
            </section>}
            <section className="people-contact-section">
              <h3 className="people-section-heading">People</h3>
              {friends.length ? friends.map((person) => <div className="contact-row" key={person.id}>
                <button className="contact-open" onClick={() => openDirect(person)}><Avatar profile={person} online={person.is_online} /><span className="contact-copy"><strong>{person.full_name}</strong><small>@{person.username}</small></span><MessageCircle size={17} /></button>
                <button className="contact-remove" aria-label={`Unfriend ${person.full_name}`} title={`Unfriend ${person.full_name}`} onClick={() => removeFriend(person)}><X size={14} /><span>Unfriend</span></button>
              </div>) : <div className="empty-sidebar"><div className="empty-icon"><Users size={20} /></div><strong>Your circle starts here</strong><span>Find people by username or Pingr ID.</span><button className="text-button" onClick={() => setTab('search')}>Find someone <ArrowUpRight size={14} /></button></div>}
            </section>
          </>}
          {tab === 'search' && <><form className="people-search" onSubmit={searchUsers}><Search size={17} /><input autoFocus value={userSearch} onChange={(event) => setUserSearch(event.target.value)} placeholder="Username or Pingr ID" /><button className="primary-button search-submit" disabled={searching}>{searching ? 'Searching…' : 'Search'}</button></form>{searchResults.map((person) => {
            const isFriend = friends.some((friend) => friend.id === person.id)
            const request = friendRequests.find((item) =>
              (item.sender_id === session.user.id && item.receiver_id === person.id) ||
              (item.sender_id === person.id && item.receiver_id === session.user.id)
            )
            return <div className="search-result" key={person.id}>
              <Avatar profile={person} online={person.is_online} />
              <span className="contact-copy"><strong>{person.full_name}</strong><small>@{person.username} · {person.user_id} · {person.is_online ? 'Online' : person.last_seen_at ? `Seen ${formatTime(person.last_seen_at)}` : 'Offline'}</small></span>
              <div className="result-actions">
                <button className="subtle-button profile-view-button" onClick={() => setProfilePreview(person)}>View profile</button>
                <FriendshipActions
                  className="search-friendship-actions"
                  person={person}
                  isFriend={isFriend}
                  request={request}
                  currentUserId={session.user.id}
                  busy={friendRequestBusy}
                  onSend={sendFriendRequest}
                  onRespond={respondFriendRequest}
                  onUnfriend={removeFriend}
                />
                <button className="primary-button result-message" onClick={() => openDirect(person)}>Message</button>
              </div>
            </div>
          })}{!searching && userSearch && !searchResults.length && <div className="empty-sidebar"><strong>No one found</strong><span>Check the spelling or try their exact username or ID.</span></div>}<div className="search-hint"><Info size={14} />Search exact usernames or unique Pingr IDs.</div></>}
          {tab === 'notifications' && (!notificationPreferences.in_app_enabled
            ? <div className="empty-sidebar"><div className="empty-icon"><Bell size={20} /></div><strong>In-app notifications are off</strong><span>Turn them on in Settings to see activity here.</span></div>
            : notifications.length
              ? <>{notifications.map((notification) => <div className={`activity-row ${notification.read_at ? '' : 'activity-row-unread'}`} key={notification.id}>
                <span className="activity-icon"><Bell size={15} /></span>
                <button className="activity-open" onClick={() => openNotification(notification)} aria-label={`${notification.read_at ? '' : 'Unread: '}${notification.title || 'Pingr update'}. ${getNotificationBody(notification, notificationPreferences.show_preview)}. Open`}>
                  <strong>{notification.title || 'Pingr update'}</strong>
                  <small>{getNotificationBody(notification, notificationPreferences.show_preview)}</small>
                  <time dateTime={notification.created_at}>{formatNotificationTime(notification.created_at)}</time>
                </button>
                {!notification.read_at && <span className="activity-unread-indicator" aria-label="Unread" />}
                <button className="icon-button notification-delete-button" onClick={() => deleteNotification(notification.id)} title="Delete notification" aria-label={`Delete notification: ${notification.title || notification.type}`}><Trash2 size={15} /></button>
              </div>)}{hasOlderNotifications && <button className="load-notifications-button" onClick={loadOlderNotifications} disabled={loadingOlderNotifications}>{loadingOlderNotifications ? 'Loading notifications…' : 'Load older notifications'}</button>}</>
              : <div className="empty-sidebar"><div className="empty-icon"><Bell size={20} /></div><strong>You're all caught up</strong><span>Your latest activity will appear here.</span></div>)}
        </div>
        <footer className="sidebar-footer">
          <div className={`footer-status connection-${connectionStatus}`} role="status" aria-live="polite"><i />{connectionStatus === 'connected' ? 'Connected' : connectionStatus === 'disconnected' ? 'Reconnecting…' : 'Connecting…'}</div>
          <button className="footer-help" onClick={() => notify('Tip: search for a username or Pingr ID to find friends.')}><CircleHelp size={15} /> Help & tips</button>
        </footer>
      </aside>

      <section className={`chat-area ${activeConversation ? 'chat-area-active' : ''}`}>
        {tab === 'admin' && isPlatformAdmin ? <AdminDashboard notify={notify} />
          : activeConversation ? <>
          <header className="chat-header">
            <button className="icon-button back-button" onClick={() => { setTab('chats'); setActiveId(null); setShowMobileMenu(false) }} aria-label="Back to chats"><ArrowLeft size={19} /></button>
            {activeConversation.is_group ? <GroupAvatar conversation={activeConversation} size="head" /> : <Avatar profile={activeMember} online={activeMember?.is_online} />}
            <button className="chat-person" onClick={() => setShowInfo(!showInfo)}><strong>{activeTitle}</strong><small>{activeConversation.is_group ? `${activeConversation.members?.length || 0} members` : activeMember?.is_online ? 'Online now' : activeStatus?.last_seen_at ? `Last seen ${formatTime(activeStatus.last_seen_at)}` : 'Offline'}</small></button>
            <div className="chat-header-actions">
              {canCallActiveMember && <>
                <button type="button" className="icon-button call-header-button" title={calling.enabled ? `Audio call ${activeTitle}` : 'Configure the call signaling service to enable calls'} aria-label={`Audio call ${activeTitle}`} disabled={!calling.enabled} onClick={() => calling.startCall(activeMember, 'audio')}><Phone size={18} /></button>
                <button type="button" className="icon-button call-header-button" title={calling.enabled ? `Video call ${activeTitle}` : 'Configure the call signaling service to enable calls'} aria-label={`Video call ${activeTitle}`} disabled={!calling.enabled} onClick={() => calling.startCall(activeMember, 'video')}><Video size={18} /></button>
              </>}
              <button className="icon-button" title="Shared images" aria-label="Open shared image gallery" onClick={openImageGallery}><Image size={18} /></button><button className="icon-button" title="Search all messages in this conversation" aria-label="Search messages" onClick={searchConversation}><Search size={18} /></button><button className="icon-button" onClick={() => setShowInfo(!showInfo)} title="Conversation details"><MoreHorizontal size={19} /></button>
            </div>
          </header>
          <div className="chat-canvas" ref={chatCanvasRef} onTouchStart={handlePullTouchStart} onTouchMove={handlePullTouchMove} onTouchEnd={handlePullTouchEnd} onTouchCancel={cancelPullGesture}>
            {renderPullRefreshIndicator()}
            {hasOlderMessages && <button className="load-older-button" type="button" onClick={loadOlderMessages} disabled={loadingOlderMessages}>{loadingOlderMessages ? 'Loading…' : 'Load older messages'}</button>}
            {pinnedMessage && <button type="button" className="pinned-message-banner" onClick={() => jumpToMessage(pinnedMessage.id)}>
              <Pin size={15} />
              <span><strong>Pinned message</strong><small>{pinnedMessage.content}</small></span>
              <ArrowUpRight size={15} />
            </button>}
            <div className="conversation-date"><span>CONVERSATION</span></div>
            {messagesLoading && <div className="message-skeleton-list" aria-label="Loading messages">
              {[0, 1, 2, 3].map((item) => <div key={item} className={`message-skeleton-row ${item % 2 ? 'message-skeleton-own' : ''}`}><span /></div>)}
            </div>}
            {!messagesLoading && messages.length === 0 && <div className="chat-empty"><span className="chat-empty-icon">{activeConversation.is_group ? <Users size={24} /> : <MessageCircle size={24} />}</span><strong>This is the start of something good.</strong><span>Say hello to {activeTitle}.</span></div>}
            {messages.map((message, index) => {
              const own = message.sender_id === session.user.id
              const previous = messages[index - 1]
              const grouped = previous?.sender_id === message.sender_id && new Date(message.created_at) - new Date(previous.created_at) < 300000
              const receipts = (message.message_receipts || []).filter((receipt) => receipt.user_id !== session.user.id)
              const delivered = own && receipts.length > 0 && receipts.every((receipt) => receipt.delivered_at)
              const seen = own && receipts.length > 0 && receipts.every((receipt) => receipt.read_at)
              const reactionGroups = Object.values((message.message_reactions || []).reduce((groups, reaction) => {
                if (!groups[reaction.emoji]) groups[reaction.emoji] = { emoji: reaction.emoji, count: 0, mine: false }
                groups[reaction.emoji].count += 1
                groups[reaction.emoji].mine ||= reaction.user_id === session.user.id
                return groups
              }, {}))
              const showDeleteForEveryone = own && Date.now() - new Date(message.created_at).getTime() <= 15 * 60 * 1000
              return <React.Fragment key={message.id}>
                {message.id === firstUnreadMessageId && <div className="unread-message-divider"><span>Unread messages</span></div>}
                <div
                  className={`message-line ${own ? 'message-own' : ''} ${grouped ? 'message-grouped' : ''} ${messageMenu?.id === message.id ? 'message-menu-open' : ''}`}
                  id={`message-${message.id}`}
                  onContextMenu={(event) => showMessageMenu(message, event)}
                  onTouchStart={() => {
                    window.clearTimeout(longPressTimerRef.current)
                    longPressTimerRef.current = window.setTimeout(() => showMessageMenu(message), 550)
                  }}
                  onTouchMove={() => window.clearTimeout(longPressTimerRef.current)}
                  onTouchEnd={() => window.clearTimeout(longPressTimerRef.current)}
                  onTouchCancel={() => window.clearTimeout(longPressTimerRef.current)}
                >
                {!own && !grouped && <Avatar profile={message.profiles} size="tiny" className="message-avatar" />}
                {!own && grouped && <span className="avatar-spacer" />}
                <div className="message-content-wrap">
                  {!own && !grouped && <span className="message-sender">{message.profiles?.full_name || 'Member'}</span>}
                  {message.reply_to && <button type="button" className="reply-quote" onClick={() => jumpToMessage(message.reply_to)}>
                    <strong>{message.reply_message?.profiles?.full_name || 'Replying to an earlier message'}</strong>
                    <span>{message.reply_message?.content || 'Original message unavailable'}</span>
                  </button>}
                  {message.forwarded_from && <div className="forwarded-label"><Forward size={12} /> Forwarded from {message.forwarded_sender_name || 'a Pingr user'}</div>}
                  {message.is_pinned && <div className="message-pin-badge"><Pin size={12} /> Pinned for everyone</div>}
                  {message.type === 'image' && <a href={message.attachment_url} target="_blank" rel="noreferrer"><img className="message-image" src={message.attachment_url} alt={message.content} loading="lazy" decoding="async" /></a>}
                  {message.type === 'video' && <video className="message-video" src={message.attachment_url} controls preload="metadata" />}
                  {message.type === 'audio' && <audio src={message.attachment_url} controls />}
                  {message.type === 'file' && <a className="file-attachment" href={message.attachment_url} target="_blank" rel="noreferrer"><FileText size={20} /><span>{message.content}<small>Open attachment</small></span></a>}
                  {message.type === 'text' && <div className="message-bubble"><span>{message.content}</span>{message.edited_at && <small className="edited-label">edited</small>}</div>}
                  <div className="message-meta">
                    <time dateTime={message.created_at}>{formatTime(message.created_at)}</time>
                    {own && (message.sendStatus === 'sending'
                      ? <Clock3 size={14} aria-label="Sending" />
                      : message.sendStatus === 'failed'
                        ? <CircleAlert size={14} className="message-failed-indicator" aria-label="Failed to send" />
                        : seen
                          ? <CheckCheck size={14} className="seen-check" aria-label="Read" />
                          : delivered
                            ? <CheckCheck size={14} aria-label="Delivered" />
                            : <Check size={14} aria-label="Sent" />)}
                  </div>
                  {message.sendStatus === 'failed' && <button type="button" className="retry-message-button" onClick={() => retryMessage(message)} disabled={busy}><RotateCw size={13} /> Retry sending</button>}
                  {reactionGroups.length > 0 && <div className="reaction-list">{reactionGroups.map((reaction) => <button className={reaction.mine ? 'reaction-own' : ''} key={reaction.emoji} title={reaction.mine ? 'Remove your reaction' : `${reaction.count} reactions`} onClick={() => reactTo(message, reaction.emoji)}>{reaction.emoji}<span>{reaction.count}</span></button>)}</div>}
                  <div className="message-action-anchor" ref={messageMenu?.id === message.id ? messageMenuRef : null}>
                    <button type="button" className="message-actions-trigger" title="Message actions" aria-label="Message actions" aria-haspopup="menu" aria-expanded={messageMenu?.id === message.id} onClick={() => messageMenu?.id === message.id ? clearMessageMenu() : setMessageMenu(message)}><MoreVertical size={17} /></button>
                    {messageMenu?.id === message.id && <div className="message-actions-menu" role="menu" aria-label="Message actions">
                      <div className="message-reaction-picker" aria-label="React with emoji">{MESSAGE_REACTION_EMOJIS.map((emoji) => <button key={emoji} type="button" role="menuitem" aria-label={`React ${emoji}`} onClick={() => reactTo(message, emoji)}>{emoji}</button>)}</div>
                      <button type="button" role="menuitem" onClick={() => { setReplyTo(message); clearMessageMenu(); document.querySelector('.composer-input input')?.focus() }}><MessageCircle size={15} />Reply</button>
                      <button type="button" role="menuitem" onClick={() => forwardMessage(message)}><Forward size={15} />Forward</button>
                      <button type="button" role="menuitem" onClick={() => { void copyMessage(message); clearMessageMenu() }}><Copy size={15} />Copy</button>
                      <button type="button" role="menuitem" onClick={() => { void toggleMessagePin(message); clearMessageMenu() }}>{message.is_pinned ? <PinOff size={15} /> : <Pin size={15} />}{message.is_pinned ? 'Unpin' : 'Pin'}</button>
                      <button type="button" role="menuitem" onClick={() => { void showMessageInfo(message); clearMessageMenu() }}><Info size={15} />Message info</button>
                      {own && message.type === 'text' && <button type="button" role="menuitem" onClick={() => { void editMessage(message); clearMessageMenu() }}><MoreHorizontal size={15} />Edit</button>}
                      {!own && <button type="button" role="menuitem" onClick={() => { void reportMessage(message); clearMessageMenu() }}><Flag size={15} />Report</button>}
                      <button type="button" role="menuitem" className="message-action-danger" onClick={() => { void deleteMessageForMe(message); clearMessageMenu() }}><Trash2 size={15} />Delete for me</button>
                      {showDeleteForEveryone && <button type="button" role="menuitem" className="message-action-danger" onClick={() => { void deleteMessageForEveryone(message); clearMessageMenu() }}><X size={15} />Delete for everyone</button>}
                    </div>}
                  </div>
                </div>
                </div>
              </React.Fragment>
            })}
            {Object.entries(typingUsers).some(([userId, isTyping]) => isTyping && userId !== session.user.id) && <div className="typing-indicator"><i /><i /><i /><span>{activeTitle} is typing</span></div>}
            <div ref={bottomRef} />
          </div>
          <form className="composer" onSubmit={sendMessage}>
            {recording
              ? <div className="voice-recording-controls" role="status" aria-live="polite">
                <span className="voice-recording-indicator"><i /><Mic size={17} /></span>
                <span className="voice-recording-copy"><strong>Recording voice message</strong><small>{formatDuration(recordingSeconds)}</small></span>
                <button type="button" className="subtle-button voice-cancel-button" onClick={discardVoiceRecording}><X size={15} />Cancel</button>
                <button type="button" className="primary-button voice-stop-button" onClick={toggleVoiceRecording} aria-label="Finish recording"><Square size={14} />Stop</button>
              </div>
              : recordedVoice
                ? <div className="voice-review-controls">
                  <span className="voice-review-icon"><Mic size={17} /></span>
                  <audio src={voicePreviewUrl} controls preload="metadata" aria-label="Preview voice message" />
                  <button type="button" className="subtle-button voice-cancel-button" disabled={voiceSending} onClick={() => setRecordedVoice(null)}><X size={15} />Discard</button>
                  <button type="button" className="primary-button voice-send-button" disabled={voiceSending || busy} onClick={sendRecordedVoice}><Send size={15} />{voiceSending ? 'Sending…' : 'Send voice'}</button>
                </div>
                : <>
                  {replyTo && <div className="replying-to"><span><strong>Replying to {replyTo.profiles?.full_name || 'yourself'}</strong><small>{replyTo.content}</small></span><button type="button" className="icon-button" onClick={() => setReplyTo(null)}><X size={16} /></button></div>}
                  {showEmoji && <div className="emoji-panel">{EMOJIS.map((emoji) => <button type="button" key={emoji} onClick={() => setDraft((current) => current + emoji)}>{emoji}</button>)}</div>}
                  {showAttach && <div className="attach-panel"><button type="button" onClick={() => { fileRef.current.accept = 'image/*'; fileRef.current.click() }}><span className="attach-image"><Image size={17} /></span>Photo or video</button><button type="button" onClick={() => { fileRef.current.accept = '*/*'; fileRef.current.click() }}><span className="attach-file"><File size={17} /></span>Document</button></div>}
                  <input ref={fileRef} hidden type="file" onChange={(event) => { uploadFile(event.target.files?.[0]); event.target.value = '' }} />
                  <button type="button" className={`composer-icon ${showAttach ? 'composer-active' : ''}`} onClick={() => { setShowAttach(!showAttach); setShowEmoji(false) }} title="Attach file"><Paperclip size={19} /></button>
                  <div className="composer-input"><input value={draft} onChange={(event) => { setDraft(event.target.value); startTyping() }} placeholder="Write a message..." aria-label="Write a message" /><button type="button" className="composer-icon emoji-button" onClick={() => { setShowEmoji(!showEmoji); setShowAttach(false) }} title="Add emoji"><Smile size={19} /></button></div>
                  <button type="button" className="composer-icon voice-button" onClick={toggleVoiceRecording} title="Record voice message" aria-label="Record voice message"><Mic size={18} /></button>
                  <button className="send-button" disabled={!draft.trim() || busy} aria-label="Send message"><Send size={18} /></button>
                </>}
          </form>
        </> : <div className="welcome-panel">
          <header className="workspace-topbar">
            <button className="icon-button mobile-menu-button" onClick={() => setShowMobileMenu(true)} aria-label="Open workspace menu"><Menu size={19} /></button>
            <BrandMark className="workspace-topbar-mark" />
            <span>Pingr <b>/</b> <strong>Messages</strong></span>
            <span className="workspace-secure"><i />Private workspace</span>
          </header>
          <div className="welcome-content">
            <div className="welcome-illustration"><div className="welcome-ring ring-one" /><div className="welcome-ring ring-two" /><span className="welcome-message welcome-brand-message"><img src={pingrIcon} alt="Pingr" /></span><span className="float-dot dot-a">✦</span><span className="float-dot dot-b">✳</span><span className="float-dot dot-c">•</span></div>
            <div className="welcome-copy">
              <BrandWordmark className="welcome-wordmark" />
              <span className="eyebrow">YOUR TEAM, IN SYNC</span>
              <h1>Work moves forward<br />when everyone’s <em>in.</em></h1>
              <p>Bring your team’s conversations together. Start a direct message or create a group to keep work moving.</p>
              <div className="welcome-actions">
                <button className="primary-button welcome-cta" onClick={() => { setTab('search'); setShowMobileMenu(true) }}><Plus size={16} />Start a conversation</button>
                <button className="welcome-secondary" onClick={() => setShowGroup(true)}><Users size={16} />Create a group</button>
              </div>
              <div className="workspace-summary">
                <button onClick={() => setTab('chats')}><MessageCircle size={16} /><span><strong>{conversations.length}</strong><small>Conversations</small></span></button>
                <button onClick={() => setTab('contacts')}><Users size={16} /><span><strong>{friends.length}</strong><small>Team contacts</small></span></button>
              </div>
            </div>
          </div>
          <span className="welcome-tip"><span>✦</span> Your conversations are private to the people in each chat.</span>
        </div>}
      </section>
      {showInfo && activeConversation && <aside className="info-panel">
        <header><strong>Details</strong><button className="icon-button" onClick={() => setShowInfo(false)}><X size={18} /></button></header>
        <div className="info-person">
          {activeConversation.is_group ? <GroupAvatar conversation={activeConversation} size="xl" /> : <Avatar profile={activeMember} size="xl" online={activeMember?.is_online} />}
          <strong>{activeTitle}</strong>
          <span>{activeConversation.is_group ? `${activeConversation.is_public ? 'Public' : 'Private'} group · ${activeConversation.members?.length || 0} members` : `@${activeMember?.username}`}</span>
          {activeConversation.is_group && activeConversation.members.some((member) => member.id === session.user.id && member.role === 'admin') && <>
            <input ref={groupAvatarInputRef} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { chooseGroupAvatar(event.target.files?.[0]); event.target.value = '' }} />
            <button type="button" className="subtle-button group-photo-button" disabled={groupAvatarBusy} onClick={() => groupAvatarInputRef.current?.click()}><ImagePlus size={14} />{groupAvatarBusy ? 'Updating photo…' : activeConversation.avatar_url ? 'Change group photo' : 'Add group photo'}</button>
          </>}
          {!activeConversation.is_group && activeMember?.user_id && <>
            <small>Pingr ID · {activeMember.user_id}</small>
            <small>{activeMember.is_online ? 'Online now' : activeStatus?.last_seen_at ? `Last seen ${formatTime(activeStatus.last_seen_at)}` : 'Offline'}</small>
          </>}
        </div>
        {activeConversation.is_group && <div className="info-members">
          <h4>MEMBERS</h4>
          {activeConversation.members?.map((member) => <div key={member.id}>
            <Avatar profile={member} size="small" online={member.is_online} />
            <span>{member.full_name}<small>{member.id === session.user.id ? 'You' : `@${member.username}`} {member.role === 'admin' ? '· Admin' : ''}</small></span>
            {activeConversation.members.find((item) => item.id === session.user.id)?.role === 'admin' && member.id !== session.user.id && <>
              <button className="text-button" onClick={() => promoteGroupMember(member.id)}>Make admin</button>
              <button className="text-button" onClick={() => removeGroupMember(member.id)}>Remove</button>
            </>}
          </div>)}
          {activeConversation.members.find((item) => item.id === session.user.id)?.role === 'admin' && <GroupAddMembers
            friends={friends.filter((friend) => !activeConversation.members.some((member) => member.id === friend.id))}
            busyId={groupMemberBusy}
            onAdd={addGroupMember}
          />}
        </div>}
        {activeConversation.is_group
          ? <div className="info-meta group-admin-actions">
            <p>{activeConversation.description || 'No group description yet.'}</p>
            <button className="subtle-button" onClick={() => renameGroup(activeConversation)}>Rename group</button>
            {activeConversation.members.find((item) => item.id === session.user.id)?.role === 'admin' && <button className="subtle-button" onClick={() => editGroupDescription(activeConversation)}>Edit description</button>}
            <button className="subtle-button" onClick={() => removeGroupMember(session.user.id)}>Leave group</button>
            {activeConversation.created_by === session.user.id && <button className="subtle-button danger-action" onClick={() => deleteGroup(activeConversation)}>Delete group</button>}
          </div>
          : <div className="info-meta">
            <span><Info size={16} />About</span>
            <p>{activeMember?.bio || 'Making room for good conversations.'}</p>
            {activeMember && <FriendshipActions
              className="people-detail-actions"
              person={activeMember}
              isFriend={activeMemberIsFriend}
              request={activeMemberRequest}
              currentUserId={session.user.id}
              busy={friendRequestBusy}
              onSend={sendFriendRequest}
              onRespond={respondFriendRequest}
              onUnfriend={removeFriend}
            />}
            <button className="subtle-button danger-action" onClick={() => blockUser(activeMember.id)}>Block user</button>
          </div>}
      </aside>}
      {profilePreview && <PublicProfileModal
        profile={profilePreview}
        isFriend={profilePreviewIsFriend}
        request={profilePreviewRequest}
        currentUserId={session.user.id}
        busy={friendRequestBusy}
        onSend={sendFriendRequest}
        onRespond={respondFriendRequest}
        onUnfriend={removeFriend}
        onClose={() => setProfilePreview(null)}
        onMessage={(person) => { setProfilePreview(null); openDirect(person) }}
      />}
      {showGallery && <ImageGalleryModal images={galleryImages} onClose={() => setShowGallery(false)} />}
      {showGroup && <GroupModal friends={friends} onClose={() => setShowGroup(false)} onCreate={createGroup} busy={busy} />}
      {groupAvatarCropFile && <AvatarCropModal
        file={groupAvatarCropFile}
        title="Adjust group photo"
        onCancel={() => setGroupAvatarCropFile(null)}
        onCrop={(croppedFile) => { setGroupAvatarCropFile(null); void uploadGroupAvatar(croppedFile) }}
      />}
      <CallOverlay
        call={calling.call}
        quality={calling.quality}
        onAccept={calling.acceptCall}
        onDecline={calling.declineCall}
        onEnd={calling.endCall}
        onToggleMicrophone={calling.toggleMicrophone}
        onToggleCamera={calling.toggleCamera}
        onSwitchCamera={calling.switchCamera}
        onConfirmSafetyCode={calling.confirmSafetyCode}
      />
      {forwardingMessage && <ForwardMessageModal
        message={forwardingMessage}
        conversations={conversations}
        currentUserId={session.user.id}
        selectedIds={forwardTargets}
        busy={forwardBusy}
        onToggle={(conversationId) => setForwardTargets((current) =>
          current.includes(conversationId) ? current.filter((id) => id !== conversationId) : [...current, conversationId])}
        onClose={() => { if (!forwardBusy) setForwardingMessage(null) }}
        onSubmit={submitForwardMessage}
      />}
      {messageInfo && <MessageInfoModal
        messageInfo={messageInfo}
        onClose={() => setMessageInfo(null)}
      />}
      {toast && <div className="toast"><span className="toast-check"><Check size={14} /></span>{toast}</div>}
      <nav className={`mobile-bottom-nav ${isPlatformAdmin ? 'mobile-bottom-nav-admin' : ''}`} aria-label="Mobile navigation">
        <button onClick={() => { setTab('chats'); setActiveId(null); setShowMobileMenu(false) }} className={tab === 'chats' ? 'mobile-nav-selected' : ''}><MessageCircle size={19} /><span>Chats</span>{unreadTotal > 0 && <i className="mobile-nav-badge">{unreadTotal}</i>}</button>
        <button onClick={() => { setTab('contacts'); setActiveId(null); setShowMobileMenu(false) }} className={tab === 'contacts' ? 'mobile-nav-selected' : ''}><Users size={19} /><span>People</span></button>
        <button onClick={() => { setTab('groups'); setActiveId(null); setShowMobileMenu(false) }} className={tab === 'groups' ? 'mobile-nav-selected' : ''}><Users size={19} /><span>Groups</span></button>
        <button onClick={() => { setTab('archived'); setActiveId(null); setShowMobileMenu(false) }} className={tab === 'archived' ? 'mobile-nav-selected' : ''}><Archive size={19} /><span>Archive</span></button>
        {isPlatformAdmin && <button onClick={() => { setTab('admin'); setActiveId(null); setShowMobileMenu(false) }} className={tab === 'admin' ? 'mobile-nav-selected' : ''}><ShieldCheck size={19} /><span>Admin</span></button>}
        <button onClick={openSettingsPage}><Settings size={19} /><span>Settings</span></button>
      </nav>
    </main>
  )
}

function ForwardMessageModal({ message, conversations, currentUserId, selectedIds, busy, onToggle, onClose, onSubmit }) {
  function conversationTitle(conversation) {
    if (conversation.is_group) return conversation.name || 'Group conversation'
    const person = conversation.members?.find((member) => member.id !== currentUserId)
    return person?.full_name || person?.username || 'Direct conversation'
  }

  return <div className="modal-backdrop message-action-backdrop" onMouseDown={(event) => {
    if (event.target === event.currentTarget && !busy) onClose()
  }}>
    <section className="message-action-modal forward-message-modal" role="dialog" aria-modal="true" aria-labelledby="forward-message-title">
      <header className="modal-header">
        <div><span className="eyebrow">SHARE A MESSAGE</span><h2 id="forward-message-title">Forward to…</h2></div>
        <button type="button" className="icon-button" aria-label="Close forward dialog" onClick={onClose} disabled={busy}><X size={19} /></button>
      </header>
      <div className="forward-source-preview"><Forward size={15} /><span>{message.content}</span></div>
      <div className="forward-conversation-list">
        {conversations.map((conversation) => <label key={conversation.id} className={selectedIds.includes(conversation.id) ? 'forward-conversation-selected' : ''}>
          <input type="checkbox" checked={selectedIds.includes(conversation.id)} onChange={() => onToggle(conversation.id)} disabled={busy} />
          <span className="forward-conversation-avatar">{conversation.is_group ? <Users size={16} /> : conversationTitle(conversation).charAt(0).toUpperCase()}</span>
          <span className="forward-conversation-copy"><strong>{conversationTitle(conversation)}</strong><small>{conversation.is_group ? 'Group' : 'Direct message'}</small></span>
        </label>)}
      </div>
      {!conversations.length && <div className="empty-sidebar">No available conversations to forward to.</div>}
      <footer className="modal-actions">
        <button type="button" className="subtle-button" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="primary-button" onClick={onSubmit} disabled={!selectedIds.length || busy}>
          <Forward size={15} />{busy ? 'Forwarding…' : `Forward${selectedIds.length ? ` (${selectedIds.length})` : ''}`}
        </button>
      </footer>
    </section>
  </div>
}

function MessageInfoModal({ messageInfo, onClose }) {
  const { message, receipts, loading } = messageInfo
  const timestamp = new Date(message.created_at)
  return <div className="modal-backdrop message-action-backdrop" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onClose()
  }}>
    <section className="message-action-modal message-info-modal" role="dialog" aria-modal="true" aria-labelledby="message-info-title">
      <header className="modal-header">
        <div><span className="eyebrow">MESSAGE DETAILS</span><h2 id="message-info-title">Message info</h2></div>
        <button type="button" className="icon-button" aria-label="Close message info" onClick={onClose}><X size={19} /></button>
      </header>
      <div className="message-info-preview"><p>{message.content}</p><time dateTime={message.created_at}>{timestamp.toLocaleString()}</time></div>
      <div className="message-info-receipts">
        <h3>Delivery status</h3>
        {loading
          ? <p className="muted">Loading delivery information…</p>
          : receipts.length
            ? receipts.map((receipt) => <div className="message-info-recipient" key={receipt.user_id}>
              <span><strong>{receipt.profiles?.full_name || receipt.profiles?.username || 'Conversation member'}</strong><small>{receipt.delivered_at ? `Delivered ${new Date(receipt.delivered_at).toLocaleString()}` : 'Not delivered yet'}{receipt.read_at ? ` · Read ${new Date(receipt.read_at).toLocaleString()}` : ''}</small></span>
              {receipt.read_at ? <CheckCheck size={17} className="seen-check" /> : receipt.delivered_at ? <CheckCheck size={17} /> : <Clock3 size={16} />}
            </div>)
            : <p className="muted">Delivery details will appear when the other participant receives the message.</p>}
      </div>
      <footer className="modal-actions"><button type="button" className="primary-button" onClick={onClose}>Done</button></footer>
    </section>
  </div>
}

function PublicProfileModal({ profile, isFriend, request, currentUserId, busy, onSend, onRespond, onUnfriend, onClose, onMessage }) {
  const status = profile.is_online
    ? 'Online now'
    : profile.last_seen_at
      ? `Last seen ${formatTime(profile.last_seen_at)}`
      : 'Offline'

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="profile-modal public-profile-modal" role="dialog" aria-modal="true" aria-labelledby="public-profile-title">
        <header className="modal-header">
          <div><h2 id="public-profile-title">Profile</h2><p>Public profile details</p></div>
          <button className="icon-button" aria-label="Close profile" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="public-profile-identity">
          <Avatar profile={profile} size="xl" online={profile.is_online} />
          <strong>{profile.full_name}</strong>
          <span>@{profile.username}</span>
          <small>{status}</small>
        </div>
        <div className="public-profile-details">
          <div><small>CHATTER ID</small><strong>{profile.user_id}</strong></div>
          <div><small>ABOUT</small><p>{profile.bio || 'This person has not added a bio yet.'}</p></div>
        </div>
        <FriendshipActions
          className="profile-friend-actions"
          person={profile}
          isFriend={isFriend}
          request={request}
          currentUserId={currentUserId}
          busy={busy}
          onSend={onSend}
          onRespond={onRespond}
          onUnfriend={onUnfriend}
        />
        <footer className="modal-actions">
          <button className="subtle-button" onClick={onClose}>Close</button>
          <button className="primary-button" onClick={() => onMessage(profile)}><MessageCircle size={16} />Message</button>
        </footer>
      </section>
    </div>
  )
}

function ImageGalleryModal({ images, onClose }) {
  return <div className="modal-backdrop image-gallery-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="image-gallery-modal" role="dialog" aria-modal="true" aria-labelledby="image-gallery-title">
      <header className="modal-header"><div><span className="eyebrow">SHARED IN THIS CONVERSATION</span><h2 id="image-gallery-title">Image gallery</h2></div><button className="icon-button" aria-label="Close image gallery" onClick={onClose}><X size={19} /></button></header>
      {images.length
        ? <div className="image-gallery-grid">{images.map((image) => <a key={image.id} href={image.attachment_url} target="_blank" rel="noreferrer" title={image.content}><img src={image.attachment_url} alt={image.content || 'Shared image'} loading="lazy" decoding="async" /><span>{formatTime(image.created_at)}</span></a>)}</div>
        : <div className="image-gallery-empty"><Image size={25} /><strong>No shared images yet</strong><span>Images shared in this conversation will appear here.</span></div>}
    </section>
  </div>
}

function FriendshipActions({ person, isFriend, request, currentUserId, busy, onSend, onRespond, onUnfriend, className = '' }) {
  const isBusy = busy === person.id || Boolean(request && busy === request.id)

  if (isFriend) {
    return <div className={`friendship-actions ${className}`}>
      <button className="subtle-button danger-action" disabled={isBusy} onClick={() => onUnfriend(person)}>
        {isBusy ? 'Working…' : 'Unfriend'}
      </button>
    </div>
  }

  if (request?.status === 'pending' && request.receiver_id === currentUserId) {
    return <div className={`friendship-actions ${className}`}>
      <button className="primary-button" disabled={isBusy} onClick={() => onRespond(request, true)}>{isBusy ? 'Working…' : 'Accept request'}</button>
      <button className="subtle-button" disabled={isBusy} onClick={() => onRespond(request, false)}>Reject</button>
    </div>
  }

  if (request?.status === 'pending') {
    return <div className={`friendship-actions ${className}`}>
      <button className="subtle-button" disabled>Request sent</button>
    </div>
  }

  if (request) {
    const status = request.status === 'rejected' ? 'Request declined' : 'Request unavailable'
    return <div className={`friendship-actions ${className}`}>
      <button className="subtle-button" disabled>{status}</button>
    </div>
  }

  return <div className={`friendship-actions ${className}`}>
    <button className="primary-button" disabled={isBusy} onClick={() => onSend(person)}>{isBusy ? 'Sending…' : 'Add friend'}</button>
  </div>
}

function GroupAddMembers({ friends, busyId, onAdd }) {
  const [query, setQuery] = useState('')
  const availableFriends = friends.filter((friend) =>
    `${friend.full_name} ${friend.username}`.toLowerCase().includes(query.trim().toLowerCase())
  )

  return <section className="group-add-members" aria-labelledby="group-add-members-title">
    <div className="group-add-members-heading">
      <h4 id="group-add-members-title">ADD MEMBERS</h4>
      <span>{friends.length} available</span>
    </div>
    {friends.length ? <>
      <label className="group-member-search">
        <Search size={14} />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a friend" aria-label="Find a friend to add" />
      </label>
      <div className="group-member-candidates">
        {availableFriends.length ? availableFriends.map((friend) => <div className="group-member-candidate" key={friend.id}>
          <Avatar profile={friend} size="small" online={friend.is_online} />
          <span><strong>{friend.full_name}</strong><small>@{friend.username}</small></span>
          <button type="button" className="subtle-button" disabled={Boolean(busyId)} onClick={() => onAdd(friend.id)}>
            <Plus size={13} />{busyId === friend.id ? 'Adding…' : 'Add'}
          </button>
        </div>) : <p className="group-member-empty">No friends match that search.</p>}
      </div>
    </> : <p className="group-member-empty">All your friends are already in this group.</p>}
  </section>
}

function SettingsModal({
  profile,
  email,
  blockedUsers,
  conversations,
  onUnblock,
  onDeleteAccount,
  onClose,
  onSignOut,
  onSave,
  theme,
  setTheme,
  notify,
  notificationPreferences,
  thisDevicePushEnabled,
  pushToggleBusy,
  pushSupported,
  notificationPermission,
  onSaveNotificationPreferences,
  onSetBrowserPushEnabled,
  onDisableAllPushDevices,
  onLoadPushDevices,
  onRemovePushDevice,
  enableNotificationSound,
  standalone = false,
}) {
  const [section, setSection] = useState(() => window.location.hash === '#settings/profile' ? 'profile' : 'privacy')
  const [form, setForm] = useState({
    discoverable: profile?.discoverable ?? true,
    show_online_status: profile?.show_online_status ?? true,
    show_last_seen: profile?.show_last_seen ?? true,
  })
  const [profileForm, setProfileForm] = useState({
    full_name: profile?.full_name || '',
    username: profile?.username || '',
    bio: profile?.bio || '',
  })
  const [saving, setSaving] = useState(false)
  const [savingProfile, setSavingProfile] = useState(false)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarCropFile, setAvatarCropFile] = useState(null)
  const [changingPassword, setChangingPassword] = useState(false)
  const [password, setPassword] = useState('')
  const [notificationForm, setNotificationForm] = useState({
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    ...notificationPreferences,
    muted_conversation_ids: notificationPreferences.muted_conversation_ids || [],
  })
  const [pushDevices, setPushDevices] = useState([])
  const [currentPushDeviceId, setCurrentPushDeviceId] = useState('')
  const [pushDevicesLoading, setPushDevicesLoading] = useState(false)
  const [removingPushDeviceId, setRemovingPushDeviceId] = useState('')
  const avatarInput = useRef(null)

  useEffect(() => {
    setNotificationForm({
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      ...notificationPreferences,
      muted_conversation_ids: notificationPreferences.muted_conversation_ids || [],
    })
  }, [notificationPreferences])

  const refreshPushDevices = useCallback(async () => {
    setPushDevicesLoading(true)
    try {
      const result = await onLoadPushDevices()
      setPushDevices(result?.devices || [])
      setCurrentPushDeviceId(result?.current_device_id || '')
    } catch (error) {
      notify(`Could not load registered devices: ${error.message}`)
    } finally {
      setPushDevicesLoading(false)
    }
  }, [notify, onLoadPushDevices])

  useEffect(() => {
    if (section === 'notifications') void refreshPushDevices()
  }, [section, thisDevicePushEnabled, refreshPushDevices])

  useEffect(() => {
    setProfileForm({
      full_name: profile?.full_name || '',
      username: profile?.username || '',
      bio: profile?.bio || '',
    })
  }, [profile?.id, profile?.full_name, profile?.username, profile?.bio])

  async function savePrivacy(event) {
    event.preventDefault()
    setSaving(true)
    const success = await onSave(form)
    setSaving(false)
    if (success) notify('Privacy settings updated.')
  }

  async function saveProfile(event) {
    event.preventDefault()
    setSavingProfile(true)
    const success = await onSave({
      full_name: profileForm.full_name.trim(),
      username: profileForm.username.trim().replace(/^@/, '').toLowerCase(),
      bio: profileForm.bio.trim(),
    })
    setSavingProfile(false)
    if (success) notify('Profile updated.')
  }

  async function uploadAvatar(file) {
    if (!file || !profile?.id) return
    if (!validateAvatarImage(file, notify)) return
    setAvatarBusy(true)
    try {
      const { width, height } = await getImageDimensions(file)
      if (width !== height || width < 640 || width > 1080) {
        notify('Profile photos must be square and between 640 × 640 and 1080 × 1080 pixels.')
        return
      }
      const path = `${profile.id}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, '_')}`
      const { error } = await supabase.storage.from('avatars').upload(path, file, { contentType: file.type })
      if (error) {
        notify(error.message)
        return
      }
      const { data } = supabase.storage.from('avatars').getPublicUrl(path)
      const success = await onSave({ avatar_url: data.publicUrl })
      if (success) notify('Profile photo updated.')
    } catch (error) {
      notify(error.message || 'Could not validate this profile photo.')
    } finally {
      setAvatarBusy(false)
    }
  }

  function chooseAvatar(file) {
    if (file && validateAvatarImage(file, notify)) setAvatarCropFile(file)
  }

  async function updatePassword(event) {
    event.preventDefault()
    setChangingPassword(true)
    const { error } = await supabase.auth.updateUser({ password })
    setChangingPassword(false)
    if (error) notify(error.message)
    else { notify('Password updated.'); setPassword('') }
  }

  async function saveNotificationSettings(event) {
    event.preventDefault()
    if (notificationForm.sound_enabled && !notificationPreferences.sound_enabled &&
      !await enableNotificationSound()) return
    const dndUntil = notificationForm.dnd_until
      ? new Date(notificationForm.dnd_until).toISOString()
      : null
    const { browser_push_enabled: _browserPushEnabled, ...editablePreferences } = notificationForm
    const saved = await onSaveNotificationPreferences({
      ...editablePreferences,
      dnd_until: dndUntil,
    })
    if (saved) notify('Notification preferences saved.')
  }

  function localDateTimeValue(value) {
    if (!value) return ''
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''
    const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    return localDate.toISOString().slice(0, 16)
  }

  function toggleMutedConversation(conversationId) {
    const mutedIds = notificationForm.muted_conversation_ids
    setNotificationForm({
      ...notificationForm,
      muted_conversation_ids: mutedIds.includes(conversationId)
        ? mutedIds.filter((id) => id !== conversationId)
        : [...mutedIds, conversationId],
    })
  }

  async function removeRegisteredDevice(device) {
    if (!window.confirm(`Remove ${device.device_name || 'this browser'} from registered notification devices?`)) return
    setRemovingPushDeviceId(device.id)
    try {
      if (await onRemovePushDevice(device.id)) {
        setPushDevices((current) => current.filter((item) => item.id !== device.id))
        notify('Device removed from browser notifications.')
      }
    } catch (error) {
      notify(`Could not remove this device: ${error.message}`)
    } finally {
      setRemovingPushDeviceId('')
    }
  }

  async function disableAllRegisteredDevices() {
    const promptText = pushDevices.length === 1
      ? 'Disable browser push notifications for this registered device?'
      : `Disable browser push notifications on all ${pushDevices.length} registered devices?`
    if (!window.confirm(promptText)) return
    if (await onDisableAllPushDevices()) {
      setPushDevices([])
      setCurrentPushDeviceId('')
    }
  }

  const otherDevicesCount = pushDevices.filter((device) => device.id !== currentPushDeviceId).length
  const pushConfigured = isPushEnvironmentConfigured()
  const pushDisabledByEnvironment = !pushSupported || !pushConfigured ||
    (!thisDevicePushEnabled && notificationPermission === 'denied')
  const pushStatusLabel = !pushSupported
    ? 'Unavailable'
    : !pushConfigured
      ? 'Not configured'
      : thisDevicePushEnabled
        ? 'Enabled'
        : notificationPermission === 'denied'
          ? 'Blocked'
          : 'Disabled'
  const pushStatusClass = thisDevicePushEnabled
    ? 'push-status-enabled'
    : !pushSupported || !pushConfigured || notificationPermission === 'denied'
      ? 'push-status-blocked'
      : 'push-status-disabled'
  const pushDescription = !pushSupported
    ? 'Browser push notifications require HTTPS and a supported browser.'
    : !pushConfigured
      ? 'Firebase Web Push configuration is missing in this build.'
      : !thisDevicePushEnabled && notificationPermission === 'denied'
        ? 'Notifications are blocked in this browser. Allow them in site settings to enable push.'
        : thisDevicePushEnabled
          ? `This device receives alerts when Pingr is in the background.${otherDevicesCount > 0 ? ` ${otherDevicesCount} other device${otherDevicesCount === 1 ? '' : 's'} also active.` : ''}`
          : `Enable alerts on this device when Pingr is in the background.${otherDevicesCount > 0 ? ` ${otherDevicesCount} other device${otherDevicesCount === 1 ? '' : 's'} active.` : ''}`

  const sections = [
    { id: 'profile', title: 'Profile', icon: UserRound },
    { id: 'privacy', title: 'Privacy & visibility', icon: Users },
    { id: 'notifications', title: 'Notifications', icon: Bell },
    { id: 'appearance', title: 'Appearance', icon: MessageCircle },
    { id: 'security', title: 'Security', icon: Settings },
    { id: 'blocked', title: 'Blocked people', icon: X },
    { id: 'account', title: 'Account', icon: Info },
  ]
  const headings = {
    profile: ['Profile', 'Update your name, username, photo, and bio.'],
    privacy: ['Privacy & visibility', 'Control what other people can see.'],
    notifications: ['Notifications', 'Choose how Pingr keeps you in the loop.'],
    appearance: ['Appearance', 'Personalize how Pingr looks on this device.'],
    security: ['Security', 'Manage your password and sign-in security.'],
    blocked: ['Blocked people', 'Review the accounts you have blocked.'],
    account: ['Account', 'Account details and sign-in actions.'],
  }

  return <>
    <div className={`modal-backdrop ${standalone ? 'settings-page-backdrop' : ''}`} onMouseDown={(event) => { if (!standalone && event.target === event.currentTarget) onClose() }}>
    <section className="settings-window">
      <header className="settings-topbar">
        <div><span className="settings-app-mark"><img src={pingrIcon} alt="" /></span><strong>Settings</strong><span className="settings-divider">/</span><span>{headings[section][0]}</span></div>
        <button className="icon-button" onClick={onClose} aria-label={standalone ? 'Back to chat' : 'Close settings'} title={standalone ? 'Back to chat' : 'Close settings'}>{standalone ? <ArrowLeft size={19} /> : <X size={19} />}</button>
      </header>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <span className="settings-nav-heading">PREFERENCES</span>
          {sections.map(({ id, title, icon: Icon }) => <button key={id} className={section === id ? 'settings-nav-item settings-nav-selected' : 'settings-nav-item'} onClick={() => setSection(id)}><Icon size={16} />{title}</button>)}
          <div className="settings-nav-account"><Avatar profile={profile} size="small" /><span><strong>{profile?.full_name}</strong><small>@{profile?.username}</small></span></div>
        </nav>
        <div className="settings-content">
          <div className="settings-section-heading"><h2>{headings[section][0]}</h2><p>{headings[section][1]}</p></div>
          {section === 'profile' && <div className="settings-options">
            <div className="profile-identity settings-profile-identity">
              <div className="settings-avatar-frame" role="img" aria-label="Profile photo">
                <Avatar profile={profile} size="xl" />
              </div>
              <div><h3>{profile?.full_name || 'Your name'}</h3><p>@{profile?.username || 'username'}</p><button className="subtle-button" type="button" disabled={avatarBusy} onClick={() => avatarInput.current?.click()}>{avatarBusy ? 'Checking and uploading…' : 'Change photo'}</button><small className="profile-photo-guidance">Crop JPG, PNG, or WebP to a square · 640–1080 px</small></div>
              <input ref={avatarInput} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { chooseAvatar(event.target.files?.[0]); event.target.value = '' }} />
            </div>
            <form className="settings-form profile-edit-form" onSubmit={saveProfile}>
              <label>Full name<input required value={profileForm.full_name} maxLength="80" onChange={(event) => setProfileForm({ ...profileForm, full_name: event.target.value })} /></label>
              <label>Username<div className="input-prefix"><span>@</span><input required pattern="[A-Za-z0-9_]{3,24}" maxLength="24" value={profileForm.username} onChange={(event) => setProfileForm({ ...profileForm, username: event.target.value })} /></div></label>
              <label>About<textarea rows="3" maxLength="160" value={profileForm.bio} onChange={(event) => setProfileForm({ ...profileForm, bio: event.target.value })} placeholder="A little about you..." /></label>
              <div className="profile-details">
                <div><span>CHATTER ID</span><strong>{profile?.user_id || '—'}</strong></div>
                <div><span>EMAIL ADDRESS</span><strong>{email || '—'}</strong></div>
                <div><span>MEMBER SINCE</span><strong>{profile?.created_at ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(profile.created_at)) : '—'}</strong></div>
              </div>
              <div className="settings-save-row"><button className="primary-button" disabled={savingProfile}>{savingProfile ? 'Saving…' : 'Save profile'}</button></div>
            </form>
          </div>}
          {section === 'privacy' && <form className="settings-options" onSubmit={savePrivacy}>
            <label className="setting-option"><span><strong>Profile discoverability</strong><small>Allow people to find you by username or Pingr ID.</small></span><input type="checkbox" checked={form.discoverable} onChange={(event) => setForm({ ...form, discoverable: event.target.checked })} /></label>
            <label className="setting-option"><span><strong>Online status</strong><small>Show your teammates when you’re currently online.</small></span><input type="checkbox" checked={form.show_online_status} onChange={(event) => setForm({ ...form, show_online_status: event.target.checked })} /></label>
            <label className="setting-option"><span><strong>Last seen</strong><small>Show when you were last active to other people.</small></span><input type="checkbox" checked={form.show_last_seen} onChange={(event) => setForm({ ...form, show_last_seen: event.target.checked })} /></label>
            <div className="settings-save-row"><button className="primary-button" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button></div>
          </form>}
          {section === 'notifications' && <form className="settings-options notification-settings" onSubmit={saveNotificationSettings}>
            <div className="setting-option notification-push-setting">
              <span>
                <span className="notification-push-title-row">
                  <strong>Browser push notifications</strong>
                  <span className={`push-status-pill ${pushStatusClass}`}>{pushStatusLabel}</span>
                </span>
                <small>{pushDescription}</small>
              </span>
              <button
                type="button"
                aria-pressed={thisDevicePushEnabled}
                disabled={pushToggleBusy || pushDisabledByEnvironment}
                className={thisDevicePushEnabled ? 'subtle-button' : 'primary-button'}
                onClick={() => void onSetBrowserPushEnabled(!thisDevicePushEnabled)}
              >
                {pushToggleBusy
                  ? (thisDevicePushEnabled ? 'Disabling…' : 'Enabling…')
                  : (thisDevicePushEnabled ? 'Disable' : 'Enable notifications')}
              </button>
            </div>
            {pushSupported && !thisDevicePushEnabled && notificationPermission === 'denied' && <div className="notification-permission-note" role="status">Notifications are blocked by this browser. Allow them in the site settings before enabling push.</div>}
            <label className="setting-option"><span><strong>In-app notifications</strong><small>Keep activity in your notification history and show the unread badge.</small></span><input type="checkbox" checked={notificationForm.in_app_enabled} onChange={(event) => setNotificationForm({ ...notificationForm, in_app_enabled: event.target.checked })} /></label>
            <label className="setting-option"><span><strong>Direct message notifications</strong><small>Include new one-to-one messages in notification history and alerts.</small></span><input type="checkbox" checked={notificationForm.message_notifications_enabled} onChange={(event) => setNotificationForm({ ...notificationForm, message_notifications_enabled: event.target.checked })} /></label>
            <label className="setting-option"><span><strong>Message sounds</strong><small>Play a short sound for incoming activity while the app is open.</small></span><input type="checkbox" checked={notificationForm.sound_enabled} onChange={(event) => setNotificationForm({ ...notificationForm, sound_enabled: event.target.checked })} /></label>
            <label className="setting-option"><span><strong>Group notifications</strong><small>Include messages and invitations from group conversations.</small></span><input type="checkbox" checked={notificationForm.group_notifications_enabled} onChange={(event) => setNotificationForm({ ...notificationForm, group_notifications_enabled: event.target.checked })} /></label>
            <label className="setting-option"><span><strong>Show message previews</strong><small>Include message text in alerts and notification history.</small></span><input type="checkbox" checked={notificationForm.show_preview} onChange={(event) => setNotificationForm({ ...notificationForm, show_preview: event.target.checked })} /></label>
            <section className="registered-push-devices" aria-label="Registered notification devices">
              <div className="registered-push-devices-heading">
                <strong>Registered devices</strong>
                <div className="registered-push-devices-actions">
                  {pushDevices.length > 0 && (pushDevices.length > 1 || !thisDevicePushEnabled) && (
                    <button type="button" className="subtle-button danger-action" disabled={pushToggleBusy || pushDevicesLoading} onClick={() => void disableAllRegisteredDevices()}>
                      Disable all
                    </button>
                  )}
                  <button type="button" className="subtle-button" disabled={pushDevicesLoading || pushToggleBusy} onClick={() => void refreshPushDevices()}>{pushDevicesLoading ? 'Refreshing…' : 'Refresh'}</button>
                </div>
              </div>
              {pushDevicesLoading && !pushDevices.length
                ? <div className="registered-push-devices-empty">Loading devices…</div>
                : pushDevices.length
                  ? <div className="blocked-list settings-blocked-list">{pushDevices.map((device) => <div key={device.id}>
                    <span><strong>{device.device_name || 'Browser device'}</strong><small>{device.id === currentPushDeviceId ? 'This device' : `Last active ${formatNotificationTime(device.updated_at)}`}</small></span>
                    <button type="button" className="subtle-button" disabled={device.id === currentPushDeviceId || removingPushDeviceId === device.id || pushToggleBusy} title={device.id === currentPushDeviceId ? 'Use the browser push control above to disable this device.' : 'Remove this registered device'} onClick={() => void removeRegisteredDevice(device)}>{device.id === currentPushDeviceId ? 'This device' : removingPushDeviceId === device.id ? 'Removing…' : 'Remove'}</button>
                  </div>)}</div>
                  : <div className="registered-push-devices-empty">No browser devices are registered.</div>}
            </section>
            <div className="notification-dnd-block">
              <label className="setting-option"><span><strong>Do Not Disturb</strong><small>Pause notifications until the selected time, or leave it blank for no end time.</small></span><input type="checkbox" checked={notificationForm.dnd_enabled} onChange={(event) => setNotificationForm({ ...notificationForm, dnd_enabled: event.target.checked })} /></label>
              {notificationForm.dnd_enabled && <label className="settings-field">Resume notifications at<input type="datetime-local" value={localDateTimeValue(notificationForm.dnd_until)} min={localDateTimeValue(new Date().toISOString())} onChange={(event) => setNotificationForm({ ...notificationForm, dnd_until: event.target.value ? new Date(event.target.value).toISOString() : null })} /></label>}
            </div>
            <fieldset className="muted-conversations">
              <legend>Muted conversations</legend>
              {conversations.length
                ? conversations.map((conversation) => {
                  const person = conversation.members?.find((member) => member.id !== profile?.id)
                  const title = conversation.is_group ? conversation.name : person?.full_name || person?.username || 'Direct message'
                  return <label key={conversation.id}><span>{title}</span><input type="checkbox" checked={notificationForm.muted_conversation_ids.includes(conversation.id)} onChange={() => toggleMutedConversation(conversation.id)} /></label>
                })
                : <small>No conversations to mute yet.</small>}
            </fieldset>
            <div className="settings-save-row"><button type="submit" className="primary-button">Save notification settings</button></div>
            <div className="settings-info-card"><Bell size={17} /><span>Background push requires Firebase Web Push configuration and the deployed Supabase notification functions. Permission is requested only when you choose Enable notifications.</span></div>
          </form>}
          {section === 'appearance' && <div className="settings-options">
            <div className="setting-option"><span><strong>Theme</strong><small>Choose the appearance used on this device.</small></span><div className="theme-choice"><button className={theme === 'light' ? 'theme-choice-selected' : ''} onClick={() => setTheme('light')}><span className="theme-preview theme-preview-light" />Light</button><button className={theme === 'dark' ? 'theme-choice-selected' : ''} onClick={() => setTheme('dark')}><span className="theme-preview theme-preview-dark" />Dark</button></div></div>
          </div>}
          {section === 'security' && <form className="settings-options" onSubmit={updatePassword}>
            <div className="settings-info-card"><Settings size={17} /><span>Password changes are securely handled by Supabase Authentication.</span></div>
            <label className="settings-field">New password<input required type="password" minLength="8" autoComplete="new-password" value={password} placeholder="At least 8 characters" onChange={(event) => setPassword(event.target.value)} /></label>
            <div className="settings-save-row"><button className="primary-button" disabled={changingPassword}>{changingPassword ? 'Updating…' : 'Update password'}</button></div>
          </form>}
          {section === 'blocked' && <div className="settings-options">{blockedUsers.length ? <div className="blocked-list settings-blocked-list">{blockedUsers.map((userId) => <div key={userId}><span><strong>{userId}</strong><small>Blocked account</small></span><button type="button" className="subtle-button" onClick={() => onUnblock(userId)}>Unblock</button></div>)}</div> : <div className="settings-empty"><span><Users size={20} /></span><strong>No blocked accounts</strong><small>People you block will appear here.</small></div>}</div>}
          {section === 'account' && <div className="settings-options">
            <div className="account-summary"><Avatar profile={profile} /><span><strong>{profile?.full_name}</strong><small>{email}</small></span></div>
            <div className="settings-info-card"><Info size={17} /><span>Your Pingr ID: <strong>{profile?.user_id}</strong></span></div>
            <button type="button" className="subtle-button account-signout" onClick={onSignOut}><LogOut size={15} />Sign out of Pingr</button>
            <div className="account-danger-zone"><strong>Delete account</strong><p>Permanently delete your account, profile, and chat history.</p><button type="button" className="subtle-button danger-action" onClick={onDeleteAccount}>Delete my account</button></div>
          </div>}
        </div>
      </div>
    </section>
    </div>
    {avatarCropFile && <AvatarCropModal
      file={avatarCropFile}
      title="Adjust profile photo"
      onCancel={() => setAvatarCropFile(null)}
      onCrop={(croppedFile) => { setAvatarCropFile(null); void uploadAvatar(croppedFile) }}
    />}
  </>
}

function GroupModal({ friends, onClose, onCreate, busy }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selected, setSelected] = useState([])
  const [isPublic, setIsPublic] = useState(false)
  const [photoFile, setPhotoFile] = useState(null)
  const [photoCropFile, setPhotoCropFile] = useState(null)
  const [photoPreview, setPhotoPreview] = useState('')
  const [photoError, setPhotoError] = useState('')
  const photoInputRef = useRef(null)

  useEffect(() => {
    if (!photoFile) { setPhotoPreview(''); return }
    const previewUrl = URL.createObjectURL(photoFile)
    setPhotoPreview(previewUrl)
    return () => URL.revokeObjectURL(previewUrl)
  }, [photoFile])

  function choosePhoto(file) {
    setPhotoError('')
    if (!file) { setPhotoFile(null); setPhotoCropFile(null); return }
    if (!validateAvatarImage(file, setPhotoError)) {
      setPhotoFile(null)
      return
    }
    setPhotoCropFile(file)
  }

  return <>
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><form className="group-modal" onSubmit={(event) => { event.preventDefault(); if (name.trim() && !photoCropFile && !photoError) onCreate(name, selected, photoFile, isPublic, description) }}>
    <header className="modal-header"><div><span className="eyebrow">BRING YOUR PEOPLE TOGETHER</span><h2>Create a group</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={19} /></button></header>
    <label>Group name<input required autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Weekend plans" maxLength="80" /></label>
    <label>Group description<textarea rows="2" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What is this group for?" maxLength="300" /></label>
    <label className="group-visibility"><span><strong>Group access</strong><small>Public groups can be discovered and joined by any signed-in user.</small></span><select value={isPublic ? 'public' : 'private'} onChange={(event) => setIsPublic(event.target.value === 'public')}><option value="private">Private · invite only</option><option value="public">Public · anyone can join</option></select></label>
    <div className="group-photo-picker">
      <span className="group-photo-preview">{photoPreview ? <img src={photoPreview} alt="" /> : <Users size={20} />}</span>
      <span><strong>Group photo</strong><small>{photoFile?.name || 'Optional · JPG, PNG, or WebP · up to 5 MB'}</small></span>
      <input ref={photoInputRef} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { choosePhoto(event.target.files?.[0]); event.target.value = '' }} />
      <button type="button" className="subtle-button" onClick={() => photoInputRef.current?.click()}><ImagePlus size={14} />Choose</button>
      {photoError && <small className="group-photo-error" role="alert">{photoError}</small>}
    </div>
    <div className="group-friends-title">ADD FRIENDS <span>{selected.length} selected</span></div>
    <div className="group-friends-list">{friends.length ? friends.map((friend) => <label className="group-friend" key={friend.id}><Avatar profile={friend} /><span><strong>{friend.full_name}</strong><small>@{friend.username}</small></span><input type="checkbox" checked={selected.includes(friend.id)} onChange={(event) => setSelected(event.target.checked ? [...selected, friend.id] : selected.filter((id) => id !== friend.id))} /></label>) : <div className="group-no-friends">Add some friends before creating a group.</div>}</div>
    <div className="modal-actions"><button type="button" className="subtle-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={!name.trim() || (!selected.length && !isPublic) || busy || Boolean(photoError) || Boolean(photoCropFile)}>{busy ? 'Creating…' : 'Create group'}</button></div>
    </form></div>
    {photoCropFile && <AvatarCropModal
      file={photoCropFile}
      title="Adjust group avatar"
      onCancel={() => setPhotoCropFile(null)}
      onCrop={(croppedFile) => { setPhotoCropFile(null); setPhotoFile(croppedFile); setPhotoError('') }}
    />}
  </>
}

function AdminDashboard({ notify }) {
  const [section, setSection] = useState('overview')
  const [users, setUsers] = useState([])
  const [groups, setGroups] = useState([])
  const [reports, setReports] = useState([])
  const [stats, setStats] = useState(null)
  const [query, setQuery] = useState('')
  const [busyAction, setBusyAction] = useState('')
  const [loading, setLoading] = useState(true)

  async function loadDashboard(searchQuery = query) {
    setLoading(true)
    try {
      const [statsResult, usersResult, groupsResult, reportsResult] = await Promise.all([
        supabase.rpc('admin_get_stats'),
        supabase.rpc('admin_get_users', { search_query: searchQuery.trim() || null, result_limit: 100 }),
        supabase.rpc('admin_get_groups'),
        supabase.from('message_reports')
          .select('id,message_id,reporter_id,message_sender_id,message_content,reason,status,created_at')
          .eq('status', 'open').order('created_at', { ascending: false }).limit(50),
      ])
      for (const result of [statsResult, usersResult, groupsResult, reportsResult]) {
        if (result.error) notify(`Could not load admin data: ${result.error.message}`)
      }
      if (!statsResult.error) setStats(Array.isArray(statsResult.data) ? statsResult.data[0] || null : statsResult.data)
      if (!usersResult.error) setUsers(usersResult.data || [])
      if (!groupsResult.error) setGroups(groupsResult.data || [])
      if (!reportsResult.error) setReports(reportsResult.data || [])
    } catch (error) {
      notify(`Could not load admin data: ${error.message}`)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadDashboard('') }, [])

  async function setUserBlocked(user, blocked) {
    const action = blocked ? 'Block' : 'Unblock'
    if (!window.confirm(`${action} ${user.full_name || user.username}'s account?`)) return
    const key = `user:${user.id}`
    setBusyAction(key)
    try {
      const { error } = await supabase.functions.invoke('admin-manage-user', {
        body: { userId: user.id, blocked },
      })
      if (error) notify(error.message)
      else {
        notify(`${user.full_name || user.username} was ${blocked ? 'blocked' : 'unblocked'}.`)
        await loadDashboard(query)
      }
    } catch (error) {
      notify(`Could not update account: ${error.message}`)
    } finally {
      setBusyAction('')
    }
  }

  async function setGroupVisibility(group, isPublic) {
    const key = `group:${group.conversation_id}`
    setBusyAction(key)
    try {
      const { error } = await supabase.rpc('admin_set_group_visibility', {
        group_id: group.conversation_id,
        make_public: isPublic,
      })
      if (error) notify(error.message)
      else {
        notify(`${group.name} is now ${isPublic ? 'public' : 'private'}.`)
        await loadDashboard(query)
      }
    } catch (error) {
      notify(`Could not update group visibility: ${error.message}`)
    } finally {
      setBusyAction('')
    }
  }

  async function deleteGroup(group) {
    if (!window.confirm(`Permanently delete "${group.name}" and its messages for everyone?`)) return
    const key = `group:${group.conversation_id}`
    setBusyAction(key)
    try {
      const { error } = await supabase.rpc('admin_delete_group', { group_id: group.conversation_id })
      if (error) notify(error.message)
      else {
        notify(`${group.name} was deleted.`)
        await loadDashboard(query)
      }
    } catch (error) {
      notify(`Could not delete group: ${error.message}`)
    } finally {
      setBusyAction('')
    }
  }

  async function reviewReport(report, action) {
    const description = action === 'remove' ? 'Remove this message for everyone?' : 'Dismiss this report?'
    if (!window.confirm(description)) return
    setBusyAction(`report:${report.id}`)
    try {
      const { error } = await supabase.rpc('admin_review_message_report', {
        report_id: report.id,
        action,
      })
      if (error) notify(error.message)
      else {
        notify(action === 'remove' ? 'Reported message removed.' : 'Report dismissed.')
        await loadDashboard(query)
      }
    } catch (error) {
      notify(`Could not review report: ${error.message}`)
    } finally {
      setBusyAction('')
    }
  }

  const navigation = [
    { id: 'overview', label: 'Overview' },
    { id: 'users', label: `People (${users.length})` },
    { id: 'groups', label: `Groups (${groups.length})` },
    { id: 'reports', label: `Reports (${reports.length})` },
  ]

  return <main className="admin-dashboard">
    <header className="admin-header">
      <div><span className="admin-eyebrow"><ShieldCheck size={14} /> PLATFORM ADMINISTRATION</span><h1>Admin console</h1><p>Manage accounts, groups, and reported messages.</p></div>
      <button className="subtle-button" onClick={() => loadDashboard(query)} disabled={loading}><RefreshCw size={15} />Refresh</button>
    </header>
    <nav className="admin-tabs" aria-label="Admin sections">
      {navigation.map((item) => <button key={item.id} className={section === item.id ? 'admin-tab admin-tab-selected' : 'admin-tab'} onClick={() => setSection(item.id)}>{item.label}</button>)}
    </nav>
    {loading && <div className="admin-loading" role="status">Loading platform data…</div>}
    {section === 'overview' && <section className="admin-stats-grid" aria-label="Platform statistics">
      <article className="admin-stat-card"><span>Registered users</span><strong>{stats?.total_users ?? '—'}</strong><small>Supabase Auth accounts</small></article>
      <article className="admin-stat-card"><span>Groups</span><strong>{stats?.total_groups ?? '—'}</strong><small>Private and public spaces</small></article>
      <article className="admin-stat-card"><span>Messages</span><strong>{stats?.total_messages ?? '—'}</strong><small>Across all conversations</small></article>
      <article className="admin-stat-card admin-stat-alert"><span>Open reports</span><strong>{stats?.open_reports ?? '—'}</strong><small>Awaiting moderator review</small></article>
      <div className="admin-note"><ShieldCheck size={18} /><span><strong>Protected controls</strong><small>Admin access is verified by signed Supabase app metadata, database policies, and server-side account management.</small></span></div>
    </section>}
    {section === 'users' && <section className="admin-panel">
      <header className="admin-panel-heading"><div><h2>People</h2><p>Review accounts and block or restore sign-in access.</p></div>
        <form className="admin-search" onSubmit={(event) => { event.preventDefault(); void loadDashboard(query) }}><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, username, or email" /><button className="subtle-button">Search</button></form>
      </header>
      <div className="admin-list">{users.map((user) => <article className="admin-user-row" key={user.id}>
        <Avatar profile={user} size="small" />
        <span><strong>{user.full_name || user.username}</strong><small>@{user.username} · {user.email}</small></span>
        <span className={user.is_banned ? 'admin-status admin-status-blocked' : 'admin-status'}>{user.is_banned ? 'Blocked' : 'Active'}</span>
        <button className={user.is_banned ? 'subtle-button' : 'subtle-button danger-action'} disabled={busyAction === `user:${user.id}`} onClick={() => setUserBlocked(user, !user.is_banned)}>{busyAction === `user:${user.id}` ? 'Saving…' : user.is_banned ? 'Unblock' : 'Block'}</button>
      </article>)}
        {!users.length && !loading && <p className="admin-empty">No accounts match this search.</p>}
      </div>
    </section>}
    {section === 'groups' && <section className="admin-panel">
      <header className="admin-panel-heading"><div><h2>Groups</h2><p>Manage group visibility or remove a group and its history.</p></div></header>
      <div className="admin-list">{groups.map((group) => <article className="admin-group-row" key={group.conversation_id}>
        <span className="admin-group-icon"><Users size={18} /></span>
        <span><strong>{group.name}</strong><small>{group.member_count} members · {group.is_public ? 'Public' : 'Private'}</small></span>
        <button className="subtle-button" disabled={busyAction === `group:${group.conversation_id}`} onClick={() => setGroupVisibility(group, !group.is_public)}>{group.is_public ? 'Make private' : 'Make public'}</button>
        <button className="subtle-button danger-action" disabled={busyAction === `group:${group.conversation_id}`} onClick={() => deleteGroup(group)}>Delete</button>
      </article>)}
        {!groups.length && !loading && <p className="admin-empty">There are no groups to manage.</p>}
      </div>
    </section>}
    {section === 'reports' && <section className="admin-panel">
      <header className="admin-panel-heading"><div><h2>Reported messages</h2><p>Review the saved message snapshot and take an action.</p></div></header>
      <div className="admin-list">{reports.map((report) => <article className="admin-report-card" key={report.id}>
        <div className="admin-report-meta"><span>Reported by {report.reporter_id.slice(0, 8)} · Sender {report.message_sender_id?.slice(0, 8) || 'deleted user'}</span><time>{formatTime(report.created_at)}</time></div>
        <blockquote>{report.message_content}</blockquote>
        <p><strong>Reason:</strong> {report.reason}</p>
        <div className="admin-report-actions">
          <button className="subtle-button" disabled={busyAction === `report:${report.id}`} onClick={() => reviewReport(report, 'dismiss')}>Dismiss</button>
          <button className="subtle-button danger-action" disabled={busyAction === `report:${report.id}`} onClick={() => reviewReport(report, 'remove')}>Remove message</button>
        </div>
      </article>)}
        {!reports.length && !loading && <p className="admin-empty">No open reports. You’re all caught up.</p>}
      </div>
    </section>}
  </main>
}

export default App
