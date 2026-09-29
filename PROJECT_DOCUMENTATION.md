# Skedula Project Documentation

## 1. Project Summary
Skedula is currently in its initial scaffolding phase. It is an AI-powered scheduling and calendar management application that integrates with Microsoft Outlook. The core functionality currently implemented is a FastAPI web server that handles the Microsoft OAuth2 authentication flow and creates events on a user's Outlook calendar using the Microsoft Graph API. The project structure and dependencies suggest plans to integrate Large Language Models (LLMs) and a relational database for advanced AI scheduling agent features.

## 2. Project Architecture
The project follows a modular directory structure, although many directories are currently set up as empty scaffolds for future development:

- **`main.py`**: The entry point of the application containing the FastAPI server setup, routes for Outlook authentication, and an initial event creation workflow.
- **`requirements.txt`**: Defines the project dependencies (FastAPI, SQLAlchemy, Langchain, LiteLLM, Google & Microsoft API clients, etc.).
- **`.env` / `.env.example`**: Environment variable configuration files holding secrets like database URLs, LLM API keys, and Microsoft OAuth credentials.
- **`api/`**: Intended for future API route definitions and controllers.
- **`core/`**: Intended for core application logic. Contains an empty `llm.py` file, suggesting future LLM configuration or wrapping.
- **`services/`**: Intended for business logic and external service integrations.
- **`src/`**: Contains an empty `agent.py`, indicating the planned implementation of an AI scheduling agent.
- **`tools/`**: Intended for agent tools/functions. Currently contains empty files for CRUD operations (`create.py`, `read.py`, `modify.py`, `delete.py`).

## 3. Tools and Technologies Used
Based on `requirements.txt` and `main.py`, the project leverages the following tools:

* **Web Framework:** FastAPI (with `fastapi[standard]`)
* **Authentication & API Integration:** Microsoft Graph API, OAuth2, `requests`, `google-api-python-client`, `google-auth`
* **AI & LLMs:** `langchain`, `langchain-openai`, `langchain-google-genai`, `litellm`
* **Database & ORM:** `sqlalchemy`, `psycopg2-binary` (PostgreSQL), `alembic` (Migrations)
* **Configuration & Validation:** `pydantic`, `pydantic-settings`, `python-dotenv`
* **Time Management:** `pytz`

## 4. All Functions (Currently Implemented)
The following functions are currently defined in `main.py`:

### `login()`
* **Route:** `GET /login`
* **Description:** Initiates the OAuth2 flow by redirecting the user to the Microsoft login page. It constructs the authorization URL with necessary parameters like `client_id`, `redirect_uri`, and required scopes (`offline_access`, `User.Read`, `Calendars.ReadWrite`).
* **Returns:** `RedirectResponse` to the Microsoft OAuth2 authorize endpoint.

### `auth_callback(code: str)`
* **Route:** `GET /outlook/callback`
* **Description:** Handles the callback from Microsoft after successful login. It takes the authorization `code` provided in the query string and exchanges it for an `access_token` and `refresh_token` by making a POST request to Microsoft's token endpoint. Following the token exchange, it immediately creates a hardcoded "AI Meeting" event on the authenticated user's calendar for May 11, 2026.
* **Returns:** A JSON object containing the authentication `tokens` and the `event` details returned from the Microsoft Graph API.

## 5. Workflow: How It Works (Current State)
The current functional workflow revolves entirely around the Outlook Calendar integration:

1. **User Initiation:** A user accesses the `/login` endpoint.
2. **Redirection to Microsoft:** The `login()` function redirects the user to the Microsoft authorization page (`login.microsoftonline.com`) requesting permissions to read and write to their calendar.
3. **User Consent:** The user logs in to their Microsoft account and consents to the requested permissions.
4. **Callback & Token Exchange:** Microsoft redirects the user back to the application's `/outlook/callback` endpoint with an authorization code.
5. **Fetching Access Token:** The `auth_callback()` function receives this code and makes a secure backend request to Microsoft to exchange it for an `access_token`.
6. **Creating Calendar Event:** Using the newly acquired `access_token` as a Bearer token in the request header, the backend makes a POST request to the Microsoft Graph API (`/v1.0/me/events`) with a hardcoded JSON payload to schedule an "AI Meeting".
7. **Response to User:** The backend returns the newly created event details and the access tokens as a JSON response to the user's browser.

## 6. Future Expansion (Implied by Architecture)
Based on the empty scaffold files, the future workflow will likely involve:
- An **AI Agent** (`src/agent.py`) that processes natural language requests from users.
- **LLM Integration** (`core/llm.py`) using LiteLLM/Langchain to understand user intents.
- **Agent Tools** (`tools/*.py`) that the AI can call to read, create, modify, or delete calendar events dynamically rather than having hardcoded dates.
- A **Database Integration** (via SQLAlchemy) to store user preferences, conversation history, and agent state.
