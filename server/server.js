const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 3001;

// Serve client files
app.use(express.static(path.join(__dirname, '..', 'client')));

// Room state
const rooms = new Map(); // Map<roomName, Set<socketId>>

io.on('connection', (socket) => {
  console.log(`[Server] Socket connected: ${socket.id}`);

  socket.on('join-room', (roomName) => {
    if (!roomName || typeof roomName !== 'string') return;
    roomName = roomName.trim().substring(0, 50);

    socket.roomName = roomName;
    socket.join(roomName);

    if (!rooms.has(roomName)) {
      rooms.set(roomName, new Set());
    }

    // Get existing users before adding the new one
    const existingUsers = [...rooms.get(roomName)];

    rooms.get(roomName).add(socket.id);

    const memberCount = rooms.get(roomName).size;
    console.log(`[Room ${roomName}] ${socket.id} joined. Members: ${memberCount}`);

    // Tell the new user who is already in the room
    socket.emit('existing-users', existingUsers);

    // Tell existing users about the new user
    socket.to(roomName).emit('user-joined', socket.id);

    // Broadcast updated participant count
    io.to(roomName).emit('participant-count', memberCount);
  });

  socket.on('signal', ({ to, signal }) => {
    io.to(to).emit('signal', { from: socket.id, signal });
  });

  socket.on('chat-message', (msg) => {
    if (!socket.roomName || !msg) return;
    socket.to(socket.roomName).emit('chat-message', {
      from: socket.id,
      msg: String(msg).substring(0, 500),
      time: Date.now()
    });
  });

  socket.on('disconnect', () => {
    console.log(`[Server] Socket disconnected: ${socket.id}`);
    const roomName = socket.roomName;
    if (!roomName || !rooms.has(roomName)) return;

    rooms.get(roomName).delete(socket.id);
    const memberCount = rooms.get(roomName).size;

    if (memberCount === 0) {
      rooms.delete(roomName);
      console.log(`[Room ${roomName}] Empty, removed.`);
    } else {
      socket.to(roomName).emit('user-left', socket.id);
      io.to(roomName).emit('participant-count', memberCount);
      console.log(`[Room ${roomName}] ${socket.id} left. Members: ${memberCount}`);
    }
  });
});

server.listen(PORT, () => {
  console.log(`[Server] Running on http://localhost:${PORT}`);
});
