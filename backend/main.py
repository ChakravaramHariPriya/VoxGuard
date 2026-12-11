
import asyncio
import json
import sqlite3

from database import (
    initialize_database,
    create_pending_order,
    update_order_status,
    get_order_by_id,
    get_connection,
    get_customer,
    get_customer_orders,
    get_activity_logs
)

from dotenv import load_dotenv
from fastapi.responses import FileResponse
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from google import genai
from validation import validate_order

load_dotenv()

client = genai.Client(
    enterprise=True,
    project="project-124092d4-1210-4bf7-b1b",
    location="global"
)

live_client = genai.Client(
    enterprise=True,
    project="project-124092d4-1210-4bf7-b1b",
    location="us-central1"
)

app = FastAPI(title="VOXGUARD API")

initialize_database()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class UserRequest(BaseModel):
    message: str


@app.middleware("http")
async def strip_api_prefix(request, call_next):
    if request.url.path.startswith("/api/"):
        request.scope["path"] = request.url.path[4:]
        request.scope["raw_path"] = request.scope["path"].encode("utf-8")
    return await call_next(request)


@app.get("/")
def home():
    return FileResponse("../frontend/dist/index.html")


@app.get("/health")
def health():
    return {"status": "healthy"}


@app.post("/ask")
def ask_gemini(request: UserRequest):
    try:
        response = client.interactions.create(
            model="gemini-3.8-flash",
            input=(
                "You are VOXGUARD, an intelligent telecom "
                "service-order assistant. Help employees "
                "understand and validate service-order requests. "
                + request.message
            )
        )

        return {
            "status": "success",
            "reply": response.output_text
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/validate")
def validate_service_order(order: dict):
    try:
        result = validate_order(order)

        return {
            "status": "success",
            "validation_result": result
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/understand-order")
def understand_order(request: UserRequest):
    try:
        prompt = f"""
You are VOXGUARD, a telecom service-order assistant.

Extract order details from this employee instruction:

{request.message}

Return ONLY a valid JSON object with these keys:
{{
    "customer": null,
    "country": null,
    "number_quantity": null,
    "service_profile": null
}}

Rules:
- Extract only information explicitly provided.
- Do not invent missing values.
- number_quantity must be an integer or null.
- Use null for missing values.
- Do not include Markdown or explanations.
"""

        response = client.interactions.create(
            model="gemini-3.8-flash",
            input=prompt
        )

        extracted_order = json.loads(response.output_text)
        validation = validate_order(extracted_order)

        follow_up_questions = {
            "country": "Which country should this service order be created for?",
            "service_profile": "Should I use the Premium or Standard service profile?",
            "customer": "What is the customer name?",
            "number_quantity": "How many numbers are required?"
        }

        questions_to_ask = []

        for error in validation["errors"]:
            for field, question in follow_up_questions.items():
                if field in error and question not in questions_to_ask:
                    questions_to_ask.append(question)

        return {
            "status": "success",
            "extracted_order": extracted_order,
            "validation_result": validation,
            "follow_up_questions": questions_to_ask
        }

    except json.JSONDecodeError:
        raise HTTPException(
            status_code=502,
            detail="Gemini returned an invalid JSON response."
        )

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class CompleteOrderRequest(BaseModel):
    original_order: dict
    answers: dict


@app.post("/complete-order")
def complete_order(request: CompleteOrderRequest):
    try:
        completed_order = request.original_order.copy()
        completed_order.update(request.answers)

        validation = validate_order(completed_order)

        return {
            "status": "success",
            "completed_order": completed_order,
            "validation_result": validation,
            "ready_for_approval": validation["valid"]
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# Submit a validated order for human approval.
@app.post("/approve-order")
def approve_order(order: dict):
    try:
        validation = validate_order(order)

        if not validation["valid"]:
            raise HTTPException(
                status_code=400,
                detail={
                    "message": "Order cannot be submitted.",
                    "errors": validation["errors"]
                }
            )

        order_id = create_pending_order(order)

        return {
            "status": "success",
            "message": "Order submitted for approval.",
            "order_id": order_id,
            "order_status": "PENDING",
            "submitted_order": order
        }

    except HTTPException:
        raise

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# Retrieve all pending orders.
@app.get("/approvals")
def get_pending_approvals():
    connection = get_connection()
    connection.row_factory = sqlite3.Row
    cursor = connection.cursor()

    try:
        cursor.execute("""
            SELECT * FROM service_orders
            WHERE status = 'PENDING'
            ORDER BY id DESC
        """)

        orders = [dict(row) for row in cursor.fetchall()]

        return {
            "status": "success",
            "total_pending": len(orders),
            "orders": orders
        }

    finally:
        connection.close()


# Approve an order.
@app.post("/approvals/{order_id}/approve")
def approve_pending_order(order_id: int):
    try:
        order = get_order_by_id(order_id)

        if not order:
            raise HTTPException(
                status_code=404,
                detail="Order not found."
            )

        if order["status"] != "PENDING":
            raise HTTPException(
                status_code=409,
                detail=f"Order is already {order['status']}."
            )

        updated = update_order_status(order_id, "APPROVED")

        if not updated:
            raise HTTPException(
                status_code=409,
                detail="Order could not be approved. Refresh and try again."
            )

        return {
            "status": "success",
            "message": "Order approved successfully.",
            "order_id": order_id,
            "order_status": "APPROVED"
        }

    except HTTPException:
        raise

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# Reject an order.
@app.post("/approvals/{order_id}/reject")
def reject_pending_order(order_id: int):
    try:
        order = get_order_by_id(order_id)

        if not order:
            raise HTTPException(
                status_code=404,
                detail="Order not found."
            )

        if order["status"] != "PENDING":
            raise HTTPException(
                status_code=409,
                detail=f"Order is already {order['status']}."
            )

        updated = update_order_status(order_id, "REJECTED")

        if not updated:
            raise HTTPException(
                status_code=409,
                detail="Order could not be rejected. Refresh and try again."
            )

        return {
            "status": "success",
            "message": "Order rejected successfully.",
            "order_id": order_id,
            "order_status": "REJECTED"
        }

    except HTTPException:
        raise

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# Retrieve all service orders.
@app.get("/orders")
def get_orders():
    connection = get_connection()
    connection.row_factory = sqlite3.Row

    try:
        cursor = connection.cursor()
        cursor.execute(
            "SELECT * FROM service_orders ORDER BY id DESC"
        )

        orders = [dict(row) for row in cursor.fetchall()]

        return {
            "status": "success",
            "total_orders": len(orders),
            "orders": orders
        }

    finally:
        connection.close()


# Retrieve all customer profiles.
@app.get("/customers")
def get_customers():
    connection = get_connection()
    connection.row_factory = sqlite3.Row

    try:
        cursor = connection.cursor()
        cursor.execute("SELECT * FROM customers ORDER BY id DESC")

        customers = [dict(row) for row in cursor.fetchall()]

        return {
            "status": "success",
            "total_customers": len(customers),
            "customers": customers
        }

    finally:
        connection.close()


# Find an existing customer and retrieve their order history.
@app.get("/customers/lookup")
def lookup_customer(customer_name: str, country: str):
    customer = get_customer(
        customer_name.strip(),
        country.strip()
    )

    if not customer:
        raise HTTPException(
            status_code=404,
            detail="Customer not found. This may be a new customer."
        )

    orders = get_customer_orders(customer["id"])

    return {
        "status": "success",
        "customer": customer,
        "total_orders": len(orders),
        "orders": orders
    }


# Retrieve orders using a customer ID.
@app.get("/customers/{customer_id}/orders")
def customer_order_history(customer_id: int):
    connection = get_connection()
    connection.row_factory = sqlite3.Row

    try:
        cursor = connection.cursor()

        cursor.execute(
            "SELECT * FROM customers WHERE id = ?",
            (customer_id,)
        )

        customer = cursor.fetchone()

    finally:
        connection.close()

    if not customer:
        raise HTTPException(
            status_code=404,
            detail="Customer not found."
        )

    orders = get_customer_orders(customer_id)

    return {
        "status": "success",
        "customer": dict(customer),
        "total_orders": len(orders),
        "orders": orders
    }


class CustomerQuestionRequest(BaseModel):
    customer_name: str
    country: str
    question: str


# Ask Gemini questions using verified customer records.
@app.post("/customer-ask")
def customer_ask(request: CustomerQuestionRequest):
    try:
        customer = get_customer(
            request.customer_name.strip(),
            request.country.strip()
        )

        if not customer:
            raise HTTPException(
                status_code=404,
                detail=(
                    "Customer not found. Please verify "
                    "the customer name and country."
                )
            )

        orders = get_customer_orders(customer["id"])

        customer_context = {
            "customer_profile": customer,
            "previous_service_orders": orders,
            "total_previous_orders": len(orders)
        }

        prompt = f"""
You are VOXGUARD, an intelligent telecom operations assistant.

Answer the employee's question using the customer records below.

CUSTOMER RECORDS:
{json.dumps(customer_context, indent=2)}

EMPLOYEE QUESTION:
{request.question}

IMPORTANT RULES:
- Use the supplied customer records as the source of truth.
- Do not invent customer details, orders, quantities, or service profiles.
- If information is not available, clearly say it is not available.
- If there are no previous orders, state that.
- Distinguish historical order details from current customer information.
- Give a concise, clear answer.
"""

        response = client.interactions.create(
            model="gemini-3.8-flash",
            input=prompt
        )

        return {
            "status": "success",
            "customer": customer,
            "total_previous_orders": len(orders),
            "question": request.question,
            "answer": response.output_text
        }

    except HTTPException:
        raise

    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=str(e)
        )




# Retrieve recent VOXGUARD activity logs.
@app.get("/activity")
def activity_log(limit: int = 100):
    if limit < 1 or limit > 500:
        raise HTTPException(
            status_code=400,
            detail="Limit must be between 1 and 500."
        )

    activities = get_activity_logs(limit)

    return {
        "status": "success",
        "total_activities": len(activities),
        "activities": activities
    }


# Gemini Live voice endpoint.
@app.websocket("/voice")
async def voice_endpoint(websocket: WebSocket):
    await websocket.accept()

    supported_languages = {
        "English": "English",
        "Telugu": "Telugu",
        "Hindi": "Hindi",
        "Tamil": "Tamil",
    }

    requested_language = websocket.query_params.get(
        "language",
        "English"
    )

    selected_language = supported_languages.get(
        requested_language,
        "English"
    )

    send_lock = asyncio.Lock()

    async def send_json(data):
        async with send_lock:
            await websocket.send_json(data)

    async def send_audio(data):
        async with send_lock:
            await websocket.send_bytes(data)

    try:
        async with live_client.aio.live.connect(
            model="gemini-3.8-live",
            config={
                "response_modalities": ["AUDIO"],
                "input_audio_transcription": {},
                "output_audio_transcription": {},
                "system_instruction": (
                    "You are VOXGUARD, a multilingual telecom "
                    "service-order assistant. "
                    f"The employee has selected {selected_language} "
                    "as their preferred language. "
                    f"You MUST speak and respond in {selected_language}. "
                    "Do not change languages unless the employee "
                    "explicitly asks. "
                    "Help employees create and understand telecom "
                    "service orders. Speak clearly, ask for missing "
                    "order details, and give concise, useful answers. "
                    "Keep customer names, telecom terms, order IDs, "
                    "and technical identifiers accurate."
                )
            }
        ) as session:

            await send_json({
                "type": "status",
                "status": "connected",
                "message": "VOXGUARD voice assistant is ready."
            })

            async def browser_to_gemini():
                while True:
                    audio_data = await websocket.receive_bytes()

                    await session.send_realtime_input(
                        audio={
                            "data": audio_data,
                            "mime_type": "audio/pcm;rate=16000"
                        }
                    )

            async def gemini_to_browser():
                async for response in session.receive():
                    content = response.server_content

                    if content:
                        if (
                            content.input_transcription
                            and content.input_transcription.text
                        ):
                            await send_json({
                                "type": "transcript",
                                "speaker": "user",
                                "text": content.input_transcription.text
                            })

                        if (
                            content.output_transcription
                            and content.output_transcription.text
                        ):
                            await send_json({
                                "type": "transcript",
                                "speaker": "assistant",
                                "text": content.output_transcription.text
                            })

                        if content.model_turn:
                            for part in content.model_turn.parts:
                                if part.inline_data:
                                    await send_audio(
                                        part.inline_data.data
                                    )

                        if content.turn_complete:
                            await send_json({
                                "type": "turn_complete"
                            })

            tasks = [
                asyncio.create_task(browser_to_gemini()),
                asyncio.create_task(gemini_to_browser())
            ]

            done, pending = await asyncio.wait(
                tasks,
                return_when=asyncio.FIRST_COMPLETED
            )

            for task in pending:
                task.cancel()

            await asyncio.gather(
                *pending,
                return_exceptions=True
            )

            for task in done:
                task.result()

    except WebSocketDisconnect:
        print("VOXGUARD voice client disconnected.")

    except Exception as e:
        print("VOXGUARD Live error:", str(e))

        try:
            await send_json({
                "type": "error",
                "message": str(e)
            })
        except Exception:
            pass


# Serve the React frontend from the same Cloud Run service.
app.mount("/", StaticFiles(directory="../frontend/dist", html=True), name="frontend")
