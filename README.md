# VOXGUARD – AI-Powered Telecom Service Order Assistant

VOXGUARD is an AI-powered telecom service-order management assistant built using Google Gemini. It helps telecom operations teams create, validate, manage, and approve service orders through natural language and real-time voice interaction.

The goal is to reduce manual effort, minimize order-entry errors, and make telecom service-order workflows faster and more efficient.

## Key Features

### 1. AI-Powered Order Creation
- Create telecom service orders using natural language.
- Extract customer details, country, number quantity, and service profile.
- Identify missing or invalid information.
- Guide users to complete incomplete orders.

### 2. Gemini Live Voice Assistant
- Real-time voice interaction powered by Gemini Live.
- Supports English, Telugu, Hindi, and Tamil.
- Manual language selection.
- Voice-based assistance for service-order workflows.

### 3. Order Validation
- Validate required order information.
- Check supported countries and service profiles.
- Prevent incomplete or invalid orders from being submitted.

### 4. Order Management
- View submitted service orders.
- Track order status.
- Access order history.

### 5. Approval Management
- Review pending service orders.
- Approve or reject orders.
- Track approval status.

### 6. Customer Management
- Look up customer information.
- View customer-related orders.
- Ask questions about customer orders using AI.

### 7. Activity Log
- Track important order and approval activities.
- Maintain visibility into workflow actions.

## Technology Stack

| Component | Technology |
|---|---|
| AI Model | Google Gemini |
| Voice AI | Gemini Live API |
| Backend | Python, FastAPI |
| Frontend | React.js, Vite |
| Database | SQLite |
| Cloud Platform | Google Cloud |
| Deployment | Google Cloud Run |
| Programming Languages | Python, JavaScript |

## Architecture

1. The user interacts with VOXGUARD through the React frontend.
2. Natural-language requests are sent to the FastAPI backend.
3. Google Gemini interprets the request and extracts service-order details.
4. The backend validates the extracted information.
5. Complete orders can be submitted for approval.
6. Order and activity information is stored in SQLite.
7. Gemini Live enables real-time voice interaction.

## Supported Demo Order Details

- Customer
- Country
- Number Quantity
- Service Profile: Premium / Standard

Supported demo countries and validation rules are configurable in the backend.

## Project Structure

```text
VOXGUARD/
│
├── backend/
│   ├── main.py
│   ├── database.py
│   ├── validation.py
│   └── requirements.txt
│
├── frontend/
│   ├── src/
│   │   ├── App.jsx
│   │   └── App.css
│   ├── public/
│   └── package.json
│
├── Dockerfile
├── .dockerignore
├── .gitignore
└── README.md
```

## Live Prototype

**Deployed Application:**  
https://voxguard-505724045206.us-central1.run.app

**GitHub Repository:**  
https://github.com/ChakravaramHariPriya/VoxGuard

## Running Locally

### Prerequisites
- Python 3.10+
- Node.js
- Google Cloud project
- Gemini API / Vertex AI access and appropriate credentials

### 1. Clone the Repository

```bash
git clone https://github.com/ChakravaramHariPriya/VoxGuard.git
cd VoxGuard
```

### 2. Set Up the Backend

```bash
cd backend
python -m venv venv
```

Activate the environment:

**Windows**
```bash
venv\Scripts\activate
```

**Linux / macOS**
```bash
source venv/bin/activate
```

Install dependencies:

```bash
pip install -r requirements.txt
```

Configure your Google Cloud credentials and project settings securely.

Start the backend:

```bash
uvicorn main:app --reload
```

Backend API documentation:

http://localhost:8000/docs

### 3. Set Up the Frontend

Open another terminal:

```bash
cd frontend
npm install
npm run dev
```

Open the local URL displayed by Vite in your terminal.

## Security Notes

- Never commit API keys, access tokens, passwords, or `.env` files.
- Configure credentials using secure environment variables.
- Use appropriate Google Cloud IAM permissions.
- The prototype uses SQLite; production deployments should use persistent managed database storage.

## Future Enhancements

- Integration with real telecom service-order systems.
- Advanced order analytics and reporting.
- Persistent cloud database integration.
- More multilingual capabilities.
- Enhanced role-based access control.
- Automated workflow recommendations.

## About

VOXGUARD demonstrates how generative AI and real-time voice interaction can simplify operational workflows in the telecommunications domain.

**Built with Google Gemini and Google Cloud for the Gemini Hackathon.**
