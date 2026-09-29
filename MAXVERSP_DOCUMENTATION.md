# Maxversp Project Documentation

## 1. Project Summary
Maxversp is an AI Calendar Agent designed to integrate with Microsoft Outlook for smart scheduling, event polishing, and conflict detection. It provides both a backend FastAPI web server and an interactive Command Line Interface (CLI) that allows users to chat naturally with the AI to manage their calendar (e.g., "Book a team meeting tomorrow"). It leverages Large Language Models (LLMs) to classify user intents and perform actions via Microsoft Graph API.

## 2. Project Architecture
The `maxversp` project is well-structured and functional, dividing responsibilities between the backend API and the CLI user interface.

- **`main.py`**: The FastAPI application setup. It configures CORS, initializes the server, and registers routers for Outlook Authentication (`src.api.auth`) and Agent interactions (`src.api.agent_router`).
- **`cli.py`**: A robust interactive terminal interface. It spins up the FastAPI server in a background thread, handles OAuth authorization via a browser, and provides a chat loop for users to interact with the AI agent.
- **`src/`**: The core application directory, containing:
  - `agents/`: Contains the AI logic (e.g., `main_agent.py` to run the agent).
  - `api/`: API routers for authentication and agent endpoints.
  - `core/`: Core configurations, logging, and database setup (`config.py`, `logger.py`, `database.py`).
  - `models/`: Database ORM models (e.g., `audit_log.py` for conversation memory).
  - `services/`: Business logic, such as `token_helper.py`, `memory_service.py`, and `identity_helper.py`.
  - `tools/`: Functions that the AI agent can call to interact with the calendar.
- **`requirements.txt`**: Project dependencies.
- **Database Scripts**: Scripts like `check_db.py`, `check_db_fast.py`, `deploy_db.py`, `seed_users.py` indicate active database management and migrations (via Alembic).

## 3. Tools and Technologies Used
- **Web Framework**: FastAPI, Uvicorn
- **Authentication**: Microsoft Graph API, OAuth2 (via browser redirect)
- **AI & LLMs**: Langchain, LiteLLM (supporting OpenAI and Google GenAI)
- **Database**: PostgreSQL (via `psycopg2-binary`), SQLAlchemy ORM, Alembic for migrations
- **Configuration**: Pydantic, Python-dotenv

## 4. All Functions

### From `main.py` (FastAPI Endpoints)
* `root()`: `GET /` — Returns basic service health status.
* `health_check()`: `GET /health` — Returns application health and current environment.

### From `cli.py` (Interactive CLI)
* `_start_server()`: Starts the FastAPI server (`uvicorn`) in a background daemon thread.
* `_wait_for_server()`: Polls the `/health` endpoint to ensure the server is ready before continuing.
* `_authorize()`: Initiates the OAuth flow by hitting the backend authorize route and opening the URL in the system's web browser. Prompts the user for their email to verify token scopes and test calendar access.
* `_handle_chat(user_input: str)`: The core chat function. It passes the user's natural language input to `run_agent()`, logs the action in the database via `log_agent_action()`, and prints the agent's intent and response.
* `_clean_user_input(user_input: str)`: Cleans terminal artifacts from input.
* `_restore_authorization_from_db()`: Attempts to automatically log the user in using the latest authorized principal saved in the database.
* `_status()`: Checks and prints the current authorization status.
* `_whoami()`: Fetches and displays the active Outlook profile details from the Graph API.
* `_calendars()`: Lists all Outlook calendars visible to the authorized token.
* `_clear()`: Clears the conversation memory (AgentAuditLog) from the database for a fresh start.
* `main()`: The entry point of the CLI. Syncs the database schema, starts the server, checks auth, and launches the `while True` chat loop.

## 5. Workflow: How It Works
1. **Startup**: The user runs `python cli.py`. The script automatically syncs the database schema and launches the `main.py` FastAPI server in a background thread on port 8000.
2. **Authorization**:
   - The CLI attempts to restore a previous session from the database.
   - If none exists, the user types `/authorize`. The CLI opens a browser to authenticate with Microsoft.
   - After logging in, the user provides their email. The system verifies the token against Microsoft Graph API.
3. **Chat Loop**: The CLI waits for user input (`You > `).
4. **Agent Processing**: 
   - When the user types a command (like "What's my schedule?"), `_handle_chat()` is triggered.
   - The input is sent to `src.agents.main_agent.run_agent()`.
   - The LLM classifies the intent (e.g., read_calendar, create_event) and executes the corresponding tools to fetch or modify data via the Microsoft Graph API.
5. **Memory Logging**: The conversation (user message and bot reply) is logged in the PostgreSQL database using `log_agent_action()`.
6. **Response**: The CLI prints the agent's response back to the terminal.
