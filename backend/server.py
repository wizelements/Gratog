from fastapi import FastAPI, APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
import json
import libsql_client
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional
import uuid
from datetime import datetime
from dotenv import load_dotenv
import asyncio
import base64
import hashlib
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
import secrets

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# Separate tables keep message identities independent of commerce accounts.
client = None

# WebSocket connection manager
class ConnectionManager:
    def __init__(self):
        self.active_connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        self.active_connections.remove(websocket)

    async def broadcast(self, message: dict):
        for connection in self.active_connections:
            try:
                await connection.send_json(message)
            except:
                pass

manager = ConnectionManager()

# Create the main app
app = FastAPI()

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Models
class MessageEnvelope(BaseModel):
    recipientDeviceId: str
    senderEphemeralPubKey: str  # base64
    wrappedCk: str  # base64
    wrappedCkIv: str = ""  # base64 IV for wrapped CK
    wrapAlg: str = "X25519+HKDF+AESGCM"

class MessageCreate(BaseModel):
    senderDeviceId: str
    kind: str = "sealed"
    ciphertext: str  # base64
    nonce: str  # base64
    envelopes: List[MessageEnvelope]

class DeviceRegister(BaseModel):
    userId: str
    deviceId: str
    handleHash: str
    identityPubKey: str  # base64

class Device(BaseModel):
    id: str = Field(alias="_id")
    identityPubKey: str

    class Config:
        populate_by_name = True

class ResolveResponse(BaseModel):
    userId: str
    devices: List[Device]

# Validation helper
def is_valid_b64(s: str, max_len: int = 200000) -> bool:
    if not isinstance(s, str) or len(s) == 0 or len(s) > max_len:
        return False
    # Basic base64 validation
    try:
        base64.b64decode(s, validate=True)
        return True
    except:
        return False

# KDS Routes
@api_router.post("/kds/registerDevice")
async def register_device(body: DeviceRegister):
    if not is_valid_b64(body.identityPubKey, 200):
        raise HTTPException(status_code=400, detail="invalid_identity_pubkey")
    
    now = datetime.utcnow().isoformat()
    await client.batch([
        libsql_client.Statement(
            "INSERT INTO kds_users VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING",
            [body.userId, body.handleHash, now]),
        libsql_client.Statement(
            "INSERT INTO kds_devices VALUES (?, ?, ?, 'active', ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET last_seen = excluded.last_seen",
            [body.deviceId, body.userId, body.identityPubKey, now, now]),
    ])

    logging.info(f"kds: register device {body.deviceId}")
    return {"ok": True}

@api_router.get("/kds/resolve")
async def resolve_devices(handleHash: str):
    if not handleHash:
        raise HTTPException(status_code=400, detail="missing_handle_hash")
    
    users = await client.execute("SELECT id FROM kds_users WHERE handle_hash=?", [handleHash])
    if not users.rows:
        return {"devices": []}
    user = {"_id": users.rows[0][0]}
    rows = await client.execute(
        "SELECT id, public_key FROM kds_devices WHERE user_id=? AND status='active' LIMIT 100",
        [user["_id"]])
    devices = [{"_id": row[0], "identityPubKey": row[1]} for row in rows.rows]

    return {
        "userId": user["_id"],
        "devices": devices
    }

# Message Routes
@api_router.post("/message")
async def post_message(body: MessageCreate):
    # Validate
    if not body.senderDeviceId or body.kind != "sealed":
        raise HTTPException(status_code=400, detail="invalid_message_payload")
    
    if not is_valid_b64(body.ciphertext) or not is_valid_b64(body.nonce):
        raise HTTPException(status_code=400, detail="invalid_ciphertext")
    
    if not body.envelopes or len(body.envelopes) == 0:
        raise HTTPException(status_code=400, detail="no_envelopes")
    
    for env in body.envelopes:
        if not is_valid_b64(env.senderEphemeralPubKey) or not is_valid_b64(env.wrappedCk):
            raise HTTPException(status_code=400, detail="invalid_envelope")
    
    # Store message
    msg_id = str(uuid.uuid4())
    doc = {
        "_id": msg_id,
        "senderDeviceId": body.senderDeviceId,
        "kind": body.kind,
        "ciphertext": body.ciphertext,
        "nonce": body.nonce,
        "envelopes": [env.dict() for env in body.envelopes],
        "createdAt": datetime.utcnow()
    }
    
    doc["createdAt"] = doc["createdAt"].isoformat()
    await client.execute("INSERT INTO kds_messages VALUES (?, ?, ?)",
                         [msg_id, doc["createdAt"], json.dumps(doc)])
    
    # Broadcast to WebSocket clients
    await manager.broadcast({"type": "new_message", "id": msg_id})
    
    logging.info(f"message: posted {msg_id}")
    return {"id": msg_id}

# Feed Route
@api_router.get("/feed")
async def get_feed(cursor: Optional[str] = None):
    before = None
    if cursor:
        try:
            before = datetime.fromisoformat(cursor).isoformat()
        except ValueError:
            raise HTTPException(status_code=400, detail="invalid_cursor")
    rows = await client.execute(
        "SELECT payload FROM kds_messages WHERE (? IS NULL OR created_at < ?) "
        "ORDER BY created_at DESC LIMIT 50", [before, before])
    items = [json.loads(row[0]) for row in rows.rows]
    next_cursor = items[-1]["createdAt"] if items else None

    return {
        "items": items,
        "nextCursor": next_cursor
    }

# WebSocket Route
@app.websocket("/realtime")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        await websocket.send_json({"type": "hello", "ts": datetime.utcnow().isoformat()})
        while True:
            # Keep connection alive
            data = await websocket.receive_text()
            # Echo or handle client messages if needed
    except WebSocketDisconnect:
        manager.disconnect(websocket)
    except Exception as e:
        logging.error(f"WebSocket error: {e}")
        manager.disconnect(websocket)

# Include the router in the main app
app.include_router(api_router)

# Create indexes on startup
@app.on_event("startup")
async def create_indexes():
    global client
    client = libsql_client.create_client(
        url=os.environ["TURSO_DATABASE_URL"], auth_token=os.environ["TURSO_AUTH_TOKEN"])
    await client.batch([
        "CREATE TABLE IF NOT EXISTS kds_users(id TEXT PRIMARY KEY, handle_hash TEXT UNIQUE, created_at TEXT)",
        "CREATE TABLE IF NOT EXISTS kds_devices(id TEXT PRIMARY KEY, user_id TEXT, public_key TEXT UNIQUE, status TEXT, created_at TEXT, last_seen TEXT)",
        "CREATE INDEX IF NOT EXISTS kds_devices_user ON kds_devices(user_id)",
        "CREATE TABLE IF NOT EXISTS kds_messages(id TEXT PRIMARY KEY, created_at TEXT, payload TEXT)",
        "CREATE INDEX IF NOT EXISTS kds_messages_time ON kds_messages(created_at DESC)",
    ])
    logging.info("Database indexes created")

@app.on_event("shutdown")
async def shutdown_db_client():
    await client.close()

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)
