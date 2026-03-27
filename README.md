# Video Meeting MVP

Aplicacao de videochamada em tempo real no navegador usando WebRTC + Socket.io.

## Funcionalidades

- Salas de reuniao via URL
- Video e audio em tempo real
- Compartilhamento de tela
- Chat em tempo real
- Controles de camera e microfone
- Indicador de quem esta falando
- Suporte a multiplos participantes

## Como rodar

```bash
cd server
npm install
node server.js
```

Abrir no navegador:

```
http://localhost:3000/?room=teste
```

## Testar

Abrir a mesma URL em duas abas ou navegadores diferentes.

## Compartilhar com outro usuario (rede diferente)

Usar Cloudflare Tunnel:

```bash
cloudflared tunnel --url http://localhost:3000
```

Enviar o link HTTPS gerado para o outro usuario, adicionando `?room=nomedasala`.

Exemplo: `https://abc123.trycloudflare.com/?room=reuniao`

## Tecnologias

- HTML / CSS / JavaScript (sem frameworks)
- Node.js + Express + Socket.io
- WebRTC (RTCPeerConnection)
- STUN + TURN servers para conectividade entre redes
