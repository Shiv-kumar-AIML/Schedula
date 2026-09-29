# AI Service Local Documentation

This folder is intended for documentation specific strictly to the AI Microservice.

## Structure
- `app/agent/`: Core ReAct loop components (planners, policies, gates).
- `app/context/`: Session state and goal management.
- `app/orchestration/`: Initial intent classification and workflow selection.
- `app/prompts/`: System prompts for the agent.
- `tests/`: Pytest suite for unit testing deterministic rules and orchestrator mock responses.
