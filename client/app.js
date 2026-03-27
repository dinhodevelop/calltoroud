// ===== Configuration =====
const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    }
  ]
};

// ===== State =====
let localStream = null;
let screenStream = null;
let socket = null;
let roomName = null;
let peers = {}; // { socketId: { pc: RTCPeerConnection, videoEl: HTMLVideoElement, audioCtx: ... } }
let isCameraOn = true;
let isMicOn = true;
let isScreenSharing = false;

// ===== DOM Elements =====
const lobby = document.getElementById('lobby');
const meeting = document.getElementById('meeting');
const roomInput = document.getElementById('room-input');
const joinBtn = document.getElementById('join-btn');
const localVideo = document.getElementById('local-video');
const localContainer = document.getElementById('local-video-container');
const videoGrid = document.getElementById('video-grid');
const toggleCameraBtn = document.getElementById('toggle-camera');
const toggleMicBtn = document.getElementById('toggle-mic');
const shareScreenBtn = document.getElementById('share-screen');
const toggleChatBtn = document.getElementById('toggle-chat');
const leaveBtn = document.getElementById('leave-btn');
const participantCountEl = document.getElementById('participant-count');
const chatPanel = document.getElementById('chat-panel');
const chatMessages = document.getElementById('chat-messages');
const chatInput = document.getElementById('chat-input');
const chatSendBtn = document.getElementById('chat-send');
const closeChatBtn = document.getElementById('close-chat');

// ===== Init =====
document.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(window.location.search);
  const roomParam = params.get('room');
  if (roomParam) {
    roomInput.value = roomParam;
  }

  joinBtn.addEventListener('click', joinRoom);
  roomInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinRoom();
  });

  toggleCameraBtn.addEventListener('click', toggleCamera);
  toggleMicBtn.addEventListener('click', toggleMic);
  shareScreenBtn.addEventListener('click', toggleScreenShare);
  toggleChatBtn.addEventListener('click', () => chatPanel.classList.toggle('hidden'));
  closeChatBtn.addEventListener('click', () => chatPanel.classList.add('hidden'));
  leaveBtn.addEventListener('click', leaveMeeting);

  chatSendBtn.addEventListener('click', sendChatMessage);
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendChatMessage();
  });
});

// ===== Join Room =====
async function joinRoom() {
  roomName = roomInput.value.trim();
  if (!roomName) {
    roomInput.focus();
    return;
  }

  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    console.log('[Media] Camera and microphone acquired');
  } catch (err) {
    console.error('[Media] Failed to get user media:', err);
    alert('Nao foi possivel acessar camera/microfone. Verifique as permissoes.');
    return;
  }

  localVideo.srcObject = localStream;

  // Show meeting UI
  lobby.classList.add('hidden');
  meeting.classList.remove('hidden');

  // Update URL
  history.replaceState(null, '', `?room=${encodeURIComponent(roomName)}`);

  // Speaking indicator for local video
  setupLocalSpeakingIndicator();

  // Connect to signaling server
  socket = io();

  socket.on('connect', () => {
    console.log('[Socket] Connected:', socket.id);
    socket.emit('join-room', roomName);
  });

  socket.on('existing-users', (userIds) => {
    console.log('[Socket] Existing users in room:', userIds);
    userIds.forEach((userId) => {
      createPeerConnection(userId, false);
    });
  });

  socket.on('user-joined', (userId) => {
    console.log('[Socket] User joined:', userId);
    createPeerConnection(userId, true);
  });

  socket.on('signal', async ({ from, signal }) => {
    try {
      if (signal.type === 'offer') {
        console.log('[WebRTC] Received offer from', from);
        if (!peers[from]) {
          createPeerConnection(from, false);
        }
        await peers[from].pc.setRemoteDescription(new RTCSessionDescription(signal));
        const answer = await peers[from].pc.createAnswer();
        await peers[from].pc.setLocalDescription(answer);
        socket.emit('signal', { to: from, signal: peers[from].pc.localDescription });
        console.log('[WebRTC] Sent answer to', from);

      } else if (signal.type === 'answer') {
        console.log('[WebRTC] Received answer from', from);
        await peers[from].pc.setRemoteDescription(new RTCSessionDescription(signal));

      } else if (signal.candidate) {
        console.log('[WebRTC] Received ICE candidate from', from);
        if (peers[from]) {
          await peers[from].pc.addIceCandidate(new RTCIceCandidate(signal));
        }
      }
    } catch (err) {
      console.error('[WebRTC] Signal handling error:', err);
    }
  });

  socket.on('user-left', (userId) => {
    console.log('[Socket] User left:', userId);
    removePeer(userId);
  });

  socket.on('participant-count', (count) => {
    participantCountEl.textContent = `${count} participante(s)`;
  });

  socket.on('chat-message', ({ from, msg, time }) => {
    appendChatMessage(from.substring(0, 6), msg, false);
  });

  socket.on('disconnect', () => {
    console.log('[Socket] Disconnected from server');
  });
}

// ===== Peer Connection =====
async function createPeerConnection(userId, isOfferer) {
  console.log(`[WebRTC] Creating peer connection for ${userId}, offerer: ${isOfferer}`);

  const pc = new RTCPeerConnection(ICE_CONFIG);

  // Add local tracks
  localStream.getTracks().forEach((track) => {
    pc.addTrack(track, localStream);
  });

  // ICE candidates
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      socket.emit('signal', { to: userId, signal: event.candidate });
      console.log('[WebRTC] Sent ICE candidate to', userId);
    }
  };

  // Create video element for remote peer
  const videoEl = document.createElement('video');
  videoEl.autoplay = true;
  videoEl.playsinline = true;

  const wrapper = document.createElement('div');
  wrapper.classList.add('video-wrapper');
  wrapper.id = `peer-${userId}`;

  const nameTag = document.createElement('span');
  nameTag.classList.add('name-tag');
  nameTag.textContent = userId.substring(0, 6);

  wrapper.appendChild(videoEl);
  wrapper.appendChild(nameTag);
  videoGrid.appendChild(wrapper);

  // Store peer
  peers[userId] = { pc, videoEl, wrapper };

  // Update local video size
  updateLocalVideoSize();

  // Remote tracks
  pc.ontrack = (event) => {
    console.log('[WebRTC] Remote track received from', userId, event.track.kind);
    if (!videoEl.srcObject) {
      videoEl.srcObject = event.streams[0];
      videoEl.play().catch(() => {});

      // Speaking indicator for remote peer
      setupSpeakingIndicator(event.streams[0], wrapper);
    }
  };

  // Connection state logging
  pc.oniceconnectionstatechange = () => {
    console.log(`[WebRTC] ICE state ${userId}: ${pc.iceConnectionState}`);
    if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
      removePeer(userId);
    }
  };

  pc.onconnectionstatechange = () => {
    console.log(`[WebRTC] Connection state ${userId}: ${pc.connectionState}`);
  };

  // Create offer if offerer
  if (isOfferer) {
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit('signal', { to: userId, signal: pc.localDescription });
      console.log('[WebRTC] Sent offer to', userId);
    } catch (err) {
      console.error('[WebRTC] Error creating offer:', err);
    }
  }
}

function removePeer(userId) {
  if (!peers[userId]) return;

  console.log('[Peer] Removing peer:', userId);
  peers[userId].pc.close();

  const wrapper = document.getElementById(`peer-${userId}`);
  if (wrapper) wrapper.remove();

  delete peers[userId];
  updateLocalVideoSize();
}

function updateLocalVideoSize() {
  const hasPeers = Object.keys(peers).length > 0;
  localContainer.classList.toggle('has-peers', hasPeers);
}

// ===== Camera Toggle =====
function toggleCamera() {
  const videoTrack = localStream.getVideoTracks()[0];
  if (!videoTrack) return;

  isCameraOn = !isCameraOn;
  videoTrack.enabled = isCameraOn;
  toggleCameraBtn.classList.toggle('off', !isCameraOn);
  console.log('[Media] Camera:', isCameraOn ? 'ON' : 'OFF');
}

// ===== Mic Toggle =====
function toggleMic() {
  const audioTrack = localStream.getAudioTracks()[0];
  if (!audioTrack) return;

  isMicOn = !isMicOn;
  audioTrack.enabled = isMicOn;
  toggleMicBtn.classList.toggle('off', !isMicOn);
  console.log('[Media] Mic:', isMicOn ? 'ON' : 'OFF');
}

// ===== Screen Sharing =====
async function toggleScreenShare() {
  if (isScreenSharing) {
    stopScreenShare();
    return;
  }

  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    console.log('[Screen] Screen share started');
  } catch (err) {
    console.log('[Screen] Screen share cancelled or failed:', err);
    return;
  }

  const screenTrack = screenStream.getVideoTracks()[0];

  // Replace video track in all peer connections
  Object.values(peers).forEach(({ pc }) => {
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) {
      sender.replaceTrack(screenTrack);
    }
  });

  // Update local video preview
  localVideo.srcObject = new MediaStream([screenTrack, ...localStream.getAudioTracks()]);

  isScreenSharing = true;
  shareScreenBtn.classList.add('active');

  // Auto-revert when user stops sharing via browser UI
  screenTrack.onended = () => {
    console.log('[Screen] Screen share ended by user');
    stopScreenShare();
  };
}

function stopScreenShare() {
  if (!isScreenSharing) return;

  const cameraTrack = localStream.getVideoTracks()[0];

  // Replace back to camera in all peer connections
  Object.values(peers).forEach(({ pc }) => {
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender && cameraTrack) {
      sender.replaceTrack(cameraTrack);
    }
  });

  // Restore local video
  localVideo.srcObject = localStream;

  // Stop screen tracks
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
  }

  isScreenSharing = false;
  shareScreenBtn.classList.remove('active');
  console.log('[Screen] Reverted to camera');
}

// ===== Leave Meeting =====
function leaveMeeting() {
  // Stop all local media
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
  }

  // Close all peer connections
  Object.keys(peers).forEach(removePeer);

  // Disconnect socket
  if (socket) {
    socket.disconnect();
    socket = null;
  }

  // Reset state
  isCameraOn = true;
  isMicOn = true;
  isScreenSharing = false;
  toggleCameraBtn.classList.remove('off');
  toggleMicBtn.classList.remove('off');
  shareScreenBtn.classList.remove('active');
  chatPanel.classList.add('hidden');
  chatMessages.innerHTML = '';

  // Show lobby
  meeting.classList.add('hidden');
  lobby.classList.remove('hidden');

  console.log('[Meeting] Left the meeting');
}

// ===== Chat =====
function sendChatMessage() {
  const msg = chatInput.value.trim();
  if (!msg || !socket) return;

  socket.emit('chat-message', msg);
  appendChatMessage('Voce', msg, true);
  chatInput.value = '';
}

function appendChatMessage(sender, text, isMine) {
  const div = document.createElement('div');
  div.classList.add('chat-msg');
  if (isMine) div.classList.add('mine');

  div.innerHTML = `
    <div class="chat-sender">${escapeHtml(sender)}</div>
    <div class="chat-text">${escapeHtml(text)}</div>
  `;

  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ===== Speaking Indicator =====
function setupSpeakingIndicator(stream, wrapperEl) {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.4;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);

    function checkAudio() {
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        sum += data[i];
      }
      const avg = sum / data.length;
      wrapperEl.classList.toggle('speaking', avg > 15);
      requestAnimationFrame(checkAudio);
    }

    checkAudio();
  } catch (err) {
    console.log('[Audio] Speaking indicator not available:', err);
  }
}

// Setup speaking indicator for local stream
function setupLocalSpeakingIndicator() {
  if (localStream) {
    setupSpeakingIndicator(localStream, localContainer);
  }
}
