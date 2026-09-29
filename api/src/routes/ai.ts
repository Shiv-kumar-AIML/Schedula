import { Router } from 'express';

const router = Router();

// Endpoint to start a conversation or send a chat to the AI Service
router.post('/chat', async (req, res) => {
    // TODO: Forward request to Python FastAPI /internal/chat endpoint
    res.json({ message: "Forwarding to AI Service..." });
});

export default router;
