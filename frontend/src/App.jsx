
import { useState, useRef, useEffect } from 'react'
import './App.css'

// Convert microphone audio to the sample rate required by Gemini Live.
function resampleAudio(audioData, inputRate, outputRate) {
  if (inputRate === outputRate) return audioData

  const ratio = inputRate / outputRate
  const newLength = Math.floor(audioData.length / ratio)
  const result = new Float32Array(newLength)

  for (let i = 0; i < newLength; i++) {
    const position = i * ratio
    const index = Math.floor(position)
    const fraction = position - index
    const nextIndex = Math.min(index + 1, audioData.length - 1)

    result[i] =
      audioData[index] * (1 - fraction) +
      audioData[nextIndex] * fraction
  }

  return result
}

// Convert Float32 audio into 16-bit PCM.
function convertToPCM(audioData) {
  const pcm = new Int16Array(audioData.length)

  for (let i = 0; i < audioData.length; i++) {
    const sample = Math.max(-1, Math.min(1, audioData[i]))
    pcm[i] = sample < 0 ? sample * 32768 : sample * 32767
  }

  return pcm
}

function App() {
  // Order workflow state
  const [instruction, setInstruction] = useState('')
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [answers, setAnswers] = useState({})
  const [completedOrder, setCompletedOrder] = useState(null)
  const [completing, setCompleting] = useState(false)
  const [submittedOrderId, setSubmittedOrderId] = useState(null)

  // Customer lookup state
  const [customerName, setCustomerName] = useState('')
  const [customerCountry, setCustomerCountry] = useState('France')
  const [customerData, setCustomerData] = useState(null)
  const [customerLoading, setCustomerLoading] = useState(false)
  const [customerError, setCustomerError] = useState('')
  const [customerQuestion, setCustomerQuestion] = useState('')
  const [customerAnswer, setCustomerAnswer] = useState('')
  const [questionLoading, setQuestionLoading] = useState(false)

  // Order History state
  const [orders, setOrders] = useState([])
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [ordersError, setOrdersError] = useState('')
  const [orderSearch, setOrderSearch] = useState('')
  const [countryFilter, setCountryFilter] = useState('All')
  const [statusFilter, setStatusFilter] = useState('All')

  // Approval workflow state
  const [pendingApprovals, setPendingApprovals] = useState([])
  const [approvalsLoading, setApprovalsLoading] = useState(false)
  const [approvalsError, setApprovalsError] = useState('')
  const [approvalActionLoading, setApprovalActionLoading] = useState(null)
  const [approvalMessage, setApprovalMessage] = useState('')

  // Activity Log state
  const [activities, setActivities] = useState([])
  const [activitiesLoading, setActivitiesLoading] = useState(false)
  const [activitiesError, setActivitiesError] = useState('')

  // Voice assistant state
  const [voiceStatus, setVoiceStatus] = useState('Disconnected')
  const [isListening, setIsListening] = useState(false)
  const [conversation, setConversation] = useState([])
  const [selectedLanguage, setSelectedLanguage] = useState('English')

  // Sidebar navigation state
  const [activeSection, setActiveSection] = useState('Dashboard')

  // Audio and WebSocket references
  const socketRef = useRef(null)
  const audioContextRef = useRef(null)
  const playbackContextRef = useRef(null)
  const microphoneRef = useRef(null)
  const processorRef = useRef(null)
  const sourceRef = useRef(null)
  const muteGainRef = useRef(null)
  const nextPlaybackTimeRef = useRef(0)

  const fields = [
    { key: 'customer', label: 'Customer Name', type: 'text' },
    {
      key: 'country',
      label: 'Country',
      type: 'select',
      options: ['France', 'Germany', 'United Kingdom'],
    },
    { key: 'number_quantity', label: 'Number Quantity', type: 'number' },
    {
      key: 'service_profile',
      label: 'Service Profile',
      type: 'select',
      options: ['Premium', 'Standard'],
    },
  ]

  const navigationItems = [
    { name: 'Dashboard', icon: '◈' },
    { name: 'Create Order', icon: '◎' },
    { name: 'Order History', icon: '▤' },
    { name: 'Approvals', icon: '✓' },
    { name: 'Activity Log', icon: '◷' },
  ]

  // Fetch actual orders from the backend.
  async function fetchOrders() {
    setOrdersLoading(true)
    setOrdersError('')

    try {
      const response = await fetch('/api/orders')
      const data = await response.json()

      if (!response.ok) {
        throw new Error(
          typeof data.detail === 'string'
            ? data.detail
            : 'Could not retrieve orders.'
        )
      }

      if (data.status !== 'success' || !Array.isArray(data.orders)) {
        throw new Error('The orders API returned an unexpected response.')
      }

      setOrders(data.orders)
    } catch (err) {
      setOrdersError(err.message || 'Could not connect to the orders API.')
    } finally {
      setOrdersLoading(false)
    }
  }

  // Fetch orders waiting for approval.
  async function fetchApprovals() {
    setApprovalsLoading(true)
    setApprovalsError('')

    try {
      const response = await fetch('/api/approvals')
      const data = await response.json()

      if (!response.ok || data.status !== 'success') {
        throw new Error(
          typeof data.detail === 'string'
            ? data.detail
            : 'Could not retrieve pending approvals.'
        )
      }

      setPendingApprovals(
        Array.isArray(data.orders) ? data.orders : []
      )
    } catch (err) {
      setApprovalsError(err.message || 'Could not load approvals.')
    } finally {
      setApprovalsLoading(false)
    }
  }

  // Fetch recent system activity.
  async function fetchActivities() {
    setActivitiesLoading(true)
    setActivitiesError('')

    try {
      const response = await fetch('/api/activity?limit=100')
      const data = await response.json()

      if (!response.ok || data.status !== 'success') {
        throw new Error(
          typeof data.detail === 'string'
            ? data.detail
            : 'Could not retrieve activity.'
        )
      }

      setActivities(
        Array.isArray(data.activities) ? data.activities : []
      )
    } catch (err) {
      setActivitiesError(
        err.message || 'Could not load the activity log.'
      )
    } finally {
      setActivitiesLoading(false)
    }
  }

  // Approve or reject a pending order.
  async function updateApproval(orderId, decision) {
    setApprovalActionLoading(`${orderId}-${decision}`)
    setApprovalsError('')
    setApprovalMessage('')

    try {
      const response = await fetch(
        `/api/approvals/${orderId}/${decision}`,
        {
          method: 'POST',
        }
      )

      const data = await response.json()

      if (!response.ok) {
        throw new Error(
          typeof data.detail === 'string'
            ? data.detail
            : `Could not ${decision} this order.`
        )
      }

      setApprovalMessage(
        `Order #${orderId} ${
          decision === 'approve' ? 'approved' : 'rejected'
        } successfully.`
      )

      await fetchApprovals()
      await fetchOrders()
    } catch (err) {
      setApprovalsError(err.message || 'Approval action failed.')
    } finally {
      setApprovalActionLoading(null)
    }
  }

  // Load relevant data when a page is opened.
  useEffect(() => {
    if (activeSection === 'Order History') {
      fetchOrders()
    }

    if (activeSection === 'Approvals') {
      fetchApprovals()
    }

    if (activeSection === 'Activity Log') {
      fetchActivities()
    }

    if (activeSection === 'Dashboard') {
      fetchOrders()
      fetchApprovals()
    }
  }, [activeSection])

  // Filter orders using search, country and status.
  const filteredOrders = orders.filter((order) => {
    const search = orderSearch.trim().toLowerCase()

    const matchesSearch =
      !search ||
      String(order.id).toLowerCase().includes(search) ||
      String(order.customer || '').toLowerCase().includes(search)

    const matchesCountry =
      countryFilter === 'All' || order.country === countryFilter

    const matchesStatus =
      statusFilter === 'All' ||
      String(order.status || '').toUpperCase() === statusFilter.toUpperCase()

    return matchesSearch && matchesCountry && matchesStatus
  })

  const availableCountries = [
    ...new Set(orders.map((order) => order.country).filter(Boolean)),
  ]

  // Play audio received from Gemini Live.
  function playGeminiAudio(audioData) {
    try {
      const playbackContext = playbackContextRef.current

      if (!playbackContext || playbackContext.state === 'closed') return

      const pcm = new Int16Array(audioData)
      const samples = new Float32Array(pcm.length)

      for (let i = 0; i < pcm.length; i++) {
        samples[i] = pcm[i] / 32768
      }

      const audioBuffer = playbackContext.createBuffer(
        1,
        samples.length,
        24000
      )

      audioBuffer.copyToChannel(samples, 0)

      const source = playbackContext.createBufferSource()
      source.buffer = audioBuffer
      source.connect(playbackContext.destination)

      const startTime = Math.max(
        playbackContext.currentTime,
        nextPlaybackTimeRef.current
      )

      source.start(startTime)
      nextPlaybackTimeRef.current = startTime + audioBuffer.duration
    } catch (err) {
      console.error('Audio playback error:', err)
    }
  }

  // Stop microphone, audio and WebSocket safely.
  async function stopVoice() {
    setIsListening(false)
    setVoiceStatus('Disconnected')

    if (processorRef.current) {
      processorRef.current.onaudioprocess = null
      processorRef.current.disconnect()
      processorRef.current = null
    }

    if (sourceRef.current) {
      sourceRef.current.disconnect()
      sourceRef.current = null
    }

    if (muteGainRef.current) {
      muteGainRef.current.disconnect()
      muteGainRef.current = null
    }

    if (microphoneRef.current) {
      microphoneRef.current.getTracks().forEach((track) => track.stop())
      microphoneRef.current = null
    }

    if (socketRef.current) {
      const socket = socketRef.current
      socketRef.current = null

      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        socket.close()
      }
    }

    if (audioContextRef.current) {
      await audioContextRef.current.close().catch(() => {})
      audioContextRef.current = null
    }

    if (playbackContextRef.current) {
      await playbackContextRef.current.close().catch(() => {})
      playbackContextRef.current = null
    }

    nextPlaybackTimeRef.current = 0
  }

  // Start Gemini Live voice conversation.
  async function startVoice() {
    try {
      setError('')
      setVoiceStatus('Requesting microphone...')

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(
          'Microphone access is unavailable. Open the application using HTTPS.'
        )
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })

      microphoneRef.current = stream

      const protocol =
        window.location.protocol === 'https:' ? 'wss:' : 'ws:'

      const socketUrl = `${protocol}//${window.location.host}/voice?language=${encodeURIComponent(selectedLanguage)}`
      const socket = new WebSocket(socketUrl)

      socket.binaryType = 'arraybuffer'
      socketRef.current = socket

      socket.onmessage = (event) => {
        if (typeof event.data === 'string') {
          try {
            const message = JSON.parse(event.data)

            if (message.type === 'transcript' && message.text?.trim()) {
              setConversation((previous) => [
                ...previous,
                {
                  id: `${Date.now()}-${Math.random()}`,
                  speaker: message.speaker,
                  text: message.text.trim(),
                },
              ])
            } else if (message.status === 'connected') {
              setVoiceStatus('Connected - listening')
            } else if (message.type === 'turn_complete') {
              setVoiceStatus('Connected - listening')
            } else if (
              message.type === 'error' ||
              message.status === 'error'
            ) {
              setVoiceStatus('Voice error')
              setError(message.message || 'Gemini Live encountered an error.')
            }
          } catch {
            console.warn('Received an unreadable voice status message.')
          }

          return
        }

        if (event.data instanceof ArrayBuffer) {
          playGeminiAudio(event.data)
        }
      }

      socket.onerror = () => {
        setVoiceStatus('Connection error')
        setError('Could not connect to the VOXGUARD voice service.')
      }

      socket.onclose = () => {
        setIsListening(false)

        if (socketRef.current === socket) {
          setVoiceStatus('Disconnected')
        }
      }

      await new Promise((resolve, reject) => {
        socket.onopen = resolve

        const previousErrorHandler = socket.onerror
        socket.onerror = (event) => {
          previousErrorHandler?.(event)
          reject(new Error('Could not establish the voice connection.'))
        }

        socket.onclose = () => {
          setIsListening(false)

          if (socketRef.current === socket) {
            setVoiceStatus('Disconnected')
          }

          reject(new Error('Voice connection closed before starting.'))
        }
      })

      const inputContext = new AudioContext()
      await inputContext.resume()
      audioContextRef.current = inputContext

      const playbackContext = new AudioContext({
        sampleRate: 24000,
      })

      await playbackContext.resume()
      playbackContextRef.current = playbackContext
      nextPlaybackTimeRef.current = 0

      const microphoneSource =
        inputContext.createMediaStreamSource(stream)

      const processor = inputContext.createScriptProcessor(
        4096,
        1,
        1
      )

      const muteGain = inputContext.createGain()
      muteGain.gain.value = 0

      processor.onaudioprocess = (event) => {
        if (socket.readyState !== WebSocket.OPEN) return

        const microphoneAudio =
          event.inputBuffer.getChannelData(0)

        const resampledAudio = resampleAudio(
          microphoneAudio,
          inputContext.sampleRate,
          16000
        )

        const pcmAudio = convertToPCM(resampledAudio)
        socket.send(pcmAudio.buffer)
      }

      microphoneSource.connect(processor)
      processor.connect(muteGain)
      muteGain.connect(inputContext.destination)

      sourceRef.current = microphoneSource
      processorRef.current = processor
      muteGainRef.current = muteGain

      setIsListening(true)
      setVoiceStatus('Connected - listening')
    } catch (err) {
      console.error('VOXGUARD voice error:', err)
      setError(err.message || 'Unable to start the voice assistant.')
      await stopVoice()
      setVoiceStatus('Connection failed')
    }
  }

  // Ask Gemini using the selected customer's database records.
  async function askCustomerQuestion(e) {
    e.preventDefault()

    if (!customerData || !customerQuestion.trim()) return

    setQuestionLoading(true)
    setCustomerAnswer('')
    setCustomerError('')

    try {
      const response = await fetch('/api/customer-ask', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          customer_name: customerData.customer.customer_name,
          country: customerData.customer.country,
          question: customerQuestion.trim(),
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(
          typeof data.detail === 'string'
            ? data.detail
            : 'Could not answer the customer question.'
        )
      }

      setCustomerAnswer(data.answer)
    } catch (err) {
      setCustomerError(err.message || 'Customer question failed.')
    } finally {
      setQuestionLoading(false)
    }
  }

  // Analyze a new order.
  async function understandOrder(e) {
    e.preventDefault()

    if (!instruction.trim()) return

    setLoading(true)
    setError('')
    setResult(null)
    setAnswers({})
    setCompletedOrder(null)
    setSubmittedOrderId(null)
    setApprovalMessage('')

    try {
      const response = await fetch('/api/understand-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: instruction }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.detail || 'Something went wrong.')
      }

      setResult(data)
    } catch (err) {
      setError(err.message || 'Could not connect to VOXGUARD backend.')
    } finally {
      setLoading(false)
    }
  }

  // Complete and validate an order.
  async function completeOrder() {
    if (!result) return

    setCompleting(true)
    setError('')
    setCompletedOrder(null)
    setSubmittedOrderId(null)

    try {
      const normalizedAnswers = { ...answers }

      if (
        normalizedAnswers.number_quantity !== undefined &&
        normalizedAnswers.number_quantity !== ''
      ) {
        normalizedAnswers.number_quantity = Number(
          normalizedAnswers.number_quantity
        )
      }

      const response = await fetch('/api/complete-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          original_order: result.extracted_order,
          answers: normalizedAnswers,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(
          typeof data.detail === 'string'
            ? data.detail
            : JSON.stringify(data.detail)
        )
      }

      setCompletedOrder(data)
    } catch (err) {
      setError(err.message || 'Could not complete the order.')
    } finally {
      setCompleting(false)
    }
  }

  // Submit a validated order to the Approvals section.
  async function submitForApproval() {
    if (
      !completedOrder?.validation_result?.valid ||
      submittedOrderId !== null
    ) {
      return
    }

    setCompleting(true)
    setError('')
    setApprovalMessage('')

    try {
      const response = await fetch('/api/approve-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(completedOrder.completed_order),
      })

      const data = await response.json()

      if (!response.ok) {
        const detail = data.detail
        throw new Error(
          typeof detail === 'string'
            ? detail
            : detail?.message || 'Could not submit the order for approval.'
        )
      }

      setSubmittedOrderId(data.order_id)

      setApprovalMessage(
        `Order #${data.order_id} submitted successfully for approval.`
      )

      await fetchApprovals()
      await fetchOrders()

      setActiveSection('Approvals')
    } catch (err) {
      setError(err.message || 'Order submission failed.')
    } finally {
      setCompleting(false)
    }
  }

  // Find an existing customer and retrieve their previous orders.
  async function lookupCustomer(e) {
    e.preventDefault()

    if (!customerName.trim()) return

    setCustomerLoading(true)
    setCustomerError('')
    setCustomerData(null)
    setCustomerAnswer('')

    try {
      const params = new URLSearchParams({
        customer_name: customerName.trim(),
        country: customerCountry,
      })

      const response = await fetch(
        `/api/customers/lookup?${params.toString()}`
      )

      const data = await response.json()

      if (!response.ok) {
        throw new Error(
          typeof data.detail === 'string'
            ? data.detail
            : 'Customer lookup failed.'
        )
      }

      setCustomerData(data)
    } catch (err) {
      setCustomerError(err.message || 'Could not retrieve customer details.')
    } finally {
      setCustomerLoading(false)
    }
  }

  const missingFields = result
    ? fields.filter((field) =>
        result.validation_result.errors.some((item) =>
          item.toLowerCase().includes(field.key)
        )
      )
    : []

  // Clean up voice resources if the component is removed.
  useEffect(() => {
    return () => {
      if (processorRef.current) {
        processorRef.current.onaudioprocess = null
        processorRef.current.disconnect()
      }

      if (sourceRef.current) sourceRef.current.disconnect()
      if (muteGainRef.current) muteGainRef.current.disconnect()

      if (microphoneRef.current) {
        microphoneRef.current.getTracks().forEach((track) => track.stop())
      }

      if (socketRef.current) socketRef.current.close()
      if (audioContextRef.current) audioContextRef.current.close()
      if (playbackContextRef.current) playbackContextRef.current.close()
    }
  }, [])

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">V</div>
          <div>
            <h2>VOXGUARD</h2>
            <span>INTELLIGENT OPERATIONS</span>
          </div>
        </div>

        <div className="nav-label">WORKSPACE</div>

        <nav>
          {navigationItems.map((item) => (
            <div
              key={item.name}
              className={`nav-item ${
                activeSection === item.name ? 'active' : ''
              }`}
              onClick={() => setActiveSection(item.name)}
              role="button"
              tabIndex={0}
              aria-current={
                activeSection === item.name ? 'page' : undefined
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setActiveSection(item.name)
                }
              }}
            >
              {item.icon} {item.name}
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="status-dot"></div>
          <span>System ready</span>
          <small>v1.0.0</small>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <span className="breadcrumb">
              Workspace / {activeSection}
            </span>
            <h1>
              {activeSection === 'Dashboard'
                ? 'Operations Dashboard'
                : activeSection}
            </h1>
          </div>

          <div className="user-profile">
            <div className="avatar">HP</div>
            <div>
              <strong>Operations User</strong>
              <span>Service Desk</span>
            </div>
          </div>
        </header>

        {activeSection === 'Dashboard' && (
          <>
            <section className="welcome">
              <div>
                <span className="eyebrow">
                  AI-POWERED WORKFLOW ASSISTANT
                </span>
                <h2>Welcome to VOXGUARD</h2>
                <p>
                  Create, validate and manage telecom service orders
                  using natural language.
                </p>
              </div>
              <div className="welcome-symbol">✳</div>
            </section>

            <section className="stats">
              <div className="stat-card">
                <span>Total Orders</span>
                <h2>{orders.length.toString().padStart(2, '0')}</h2>
                <small>Orders currently loaded</small>
              </div>

              <div className="stat-card">
                <span>Pending Approvals</span>
                <h2>{pendingApprovals.length}</h2>
                <small>Orders awaiting your review</small>
              </div>

              <div className="stat-card">
                <span>System Status</span>
                <h2 className="online">Online</h2>
                <small>Backend status depends on server availability</small>
              </div>
            </section>

            {/* Existing customer lookup */}
            <section className="customer-lookup-panel">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">CUSTOMER MANAGEMENT</span>
                  <h2>Existing Customer Lookup</h2>
                  <p>
                    Find a customer and view their previous service orders.
                  </p>
                </div>
                <span className="ai-badge">Customer Records</span>
              </div>

              <form
                onSubmit={lookupCustomer}
                className="customer-lookup-form"
              >
                <div className="customer-input-group">
                  <label htmlFor="customer-search-name">
                    Customer Name
                  </label>
                  <input
                    id="customer-search-name"
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Enter exact customer name"
                    required
                  />
                </div>

                <div className="customer-input-group">
                  <label htmlFor="customer-search-country">Country</label>
                  <select
                    id="customer-search-country"
                    value={customerCountry}
                    onChange={(e) => setCustomerCountry(e.target.value)}
                  >
                    <option>France</option>
                    <option>Germany</option>
                    <option>United Kingdom</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={customerLoading || !customerName.trim()}
                >
                  {customerLoading ? 'Searching...' : 'Search Customer'}
                </button>
              </form>

              {customerError && (
                <div className="error-message">{customerError}</div>
              )}

              {customerData && (
                <div className="customer-results">
                  <h3>Customer Profile</h3>

                  <div className="customer-profile-grid">
                    <div className="detail">
                      <span>Customer ID</span>
                      <strong>{customerData.customer.id}</strong>
                    </div>
                    <div className="detail">
                      <span>Customer Name</span>
                      <strong>{customerData.customer.customer_name}</strong>
                    </div>
                    <div className="detail">
                      <span>Country</span>
                      <strong>{customerData.customer.country}</strong>
                    </div>
                    <div className="detail">
                      <span>Total Previous Orders</span>
                      <strong>{customerData.total_orders}</strong>
                    </div>
                  </div>

                  <div className="customer-ai-section">
                    <h3>Ask VOXGUARD about this Customer</h3>
                    <p>
                      Ask questions about this customer's profile and
                      previous orders.
                    </p>

                    <form onSubmit={askCustomerQuestion}>
                      <textarea
                        value={customerQuestion}
                        onChange={(e) =>
                          setCustomerQuestion(e.target.value)
                        }
                        placeholder="Example: How many numbers did this customer order previously?"
                        rows="3"
                      />

                      <button
                        type="submit"
                        disabled={
                          questionLoading || !customerQuestion.trim()
                        }
                      >
                        {questionLoading ? 'Thinking...' : '✦ Ask Gemini'}
                      </button>
                    </form>

                    {customerError && (
                      <div className="error-message">{customerError}</div>
                    )}

                    {customerAnswer && (
                      <div className="customer-ai-answer">
                        <strong>VOXGUARD Answer</strong>
                        <p>{customerAnswer}</p>
                      </div>
                    )}
                  </div>

                  <h3>Previous Service Orders</h3>

                  {customerData.orders.length === 0 ? (
                    <p>
                      No previous service orders found for this customer.
                    </p>
                  ) : (
                    <div className="customer-orders-list">
                      {customerData.orders.map((order) => (
                        <div className="customer-order-card" key={order.id}>
                          <div className="customer-order-heading">
                            <strong>Order #{order.id}</strong>
                            <span>{order.status}</span>
                          </div>

                          <div className="customer-profile-grid">
                            <div className="detail">
                              <span>Country</span>
                              <strong>{order.country}</strong>
                            </div>
                            <div className="detail">
                              <span>Number Quantity</span>
                              <strong>{order.number_quantity}</strong>
                            </div>
                            <div className="detail">
                              <span>Service Profile</span>
                              <strong>{order.service_profile}</strong>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Gemini Live voice assistant */}
            <section className="voice-panel">
              <span className="eyebrow">
                GEMINI LIVE · REAL-TIME AUDIO
              </span>
              <h2>Talk to VOXGUARD</h2>
              <p>
                Use your voice to describe a telecom service order.
                VOXGUARD can listen and respond using Gemini Live.
              </p>

              <div className="voice-language-selector">
                <label htmlFor="voice-language">
                  Choose your preferred language
                </label>
                <select
                  id="voice-language"
                  value={selectedLanguage}
                  onChange={(e) => setSelectedLanguage(e.target.value)}
                  disabled={isListening}
                >
                  <option value="English">English</option>
                  <option value="Telugu">తెలుగు (Telugu)</option>
                  <option value="Hindi">हिन्दी (Hindi)</option>
                  <option value="Tamil">தமிழ் (Tamil)</option>
                </select>
                <small>
                  VOXGUARD will communicate in your selected language.
                </small>
              </div>

              <div className="voice-controls">
                {!isListening ? (
                  <button
                    type="button"
                    className="voice-button"
                    onClick={startVoice}
                  >
                    🎙 Start Voice Assistant
                  </button>
                ) : (
                  <button type="button" onClick={stopVoice}>
                    ■ Stop Listening
                  </button>
                )}

                <span
                  className={`voice-status ${
                    voiceStatus.includes('Connected')
                      ? 'connected'
                      : voiceStatus.includes('error') ||
                          voiceStatus.includes('failed')
                        ? 'error'
                        : ''
                  }`}
                >
                  {voiceStatus}
                </span>
              </div>

              {error && <div className="error-message">{error}</div>}

              <div className="conversation-panel">
                <div className="conversation-heading">
                  <h3>Live Conversation</h3>
                  <button
                    type="button"
                    onClick={() => setConversation([])}
                    disabled={conversation.length === 0}
                  >
                    Clear conversation
                  </button>
                </div>

                <div
                  className="conversation-messages"
                  aria-live="polite"
                >
                  {conversation.length === 0 ? (
                    <p className="conversation-empty">
                      Your conversation with VOXGUARD will appear here.
                      Start speaking to see live transcriptions.
                    </p>
                  ) : (
                    conversation.map((message) => (
                      <div
                        className={`conversation-message ${
                          message.speaker === 'user'
                            ? 'user-message'
                            : 'assistant-message'
                        }`}
                        key={message.id}
                      >
                        <strong>
                          {message.speaker === 'user'
                            ? 'You'
                            : 'VOXGUARD'}
                        </strong>
                        <p>{message.text}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>
          </>
        )}

        {activeSection === 'Create Order' && (
          <section className="workspace">
            <div className="section-heading">
              <div>
                <span className="eyebrow">NEW SERVICE REQUEST</span>
                <h2>Create a service order</h2>
                <p>Describe the order in your own words.</p>
              </div>
              <span className="ai-badge">✦ Gemini AI</span>
            </div>

            <form onSubmit={understandOrder}>
              <label htmlFor="instruction">Order instruction</label>

              <textarea
                id="instruction"
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder="Example: Create a new service order for ABC customer in France for 100 numbers with Premium profile..."
                rows="5"
              />

              <div className="form-footer">
                <span>VOXGUARD will identify missing information.</span>

                <button
                  type="submit"
                  disabled={loading || !instruction.trim()}
                >
                  {loading ? 'Processing...' : '✦ Analyze Order'}
                </button>
              </div>
            </form>

            {error && <div className="error-message">{error}</div>}

            {result && (
              <div className="result-panel">
                <h3>Order Analysis</h3>

                <div className="order-details">
                  {fields.map((field) => (
                    <div className="detail" key={field.key}>
                      <span>{field.label}</span>
                      <strong>
                        {result.extracted_order[field.key] ?? 'Missing'}
                      </strong>
                    </div>
                  ))}
                </div>

                <h3>Validation</h3>

                <p>
                  {result.validation_result.valid
                    ? '✓ Order passed validation.'
                    : '⚠ Additional information or corrections required.'}
                </p>

                {result.validation_result.errors.map((item, index) => (
                  <p className="error-message" key={index}>
                    {item}
                  </p>
                ))}

                {result.follow_up_questions?.length > 0 && (
                  <>
                    <h3>Information Required</h3>
                    {result.follow_up_questions.map((question, index) => (
                      <p key={index}>• {question}</p>
                    ))}
                  </>
                )}

                {missingFields.length > 0 && (
                  <div className="correction-section">
                    <h3>Complete Missing Information</h3>
                    <p>
                      Please provide or correct the following details
                      before continuing.
                    </p>

                    {missingFields.map((field) => (
                      <div className="form-field" key={field.key}>
                        <label htmlFor={field.key}>{field.label}</label>

                        {field.type === 'select' ? (
                          <select
                            id={field.key}
                            value={answers[field.key] || ''}
                            onChange={(e) =>
                              setAnswers({
                                ...answers,
                                [field.key]: e.target.value,
                              })
                            }
                          >
                            <option value="">
                              Select {field.label}
                            </option>
                            {field.options.map((option) => (
                              <option key={option} value={option}>
                                {option}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id={field.key}
                            type={field.type}
                            min={field.type === 'number' ? 1 : undefined}
                            value={answers[field.key] ?? ''}
                            onChange={(e) =>
                              setAnswers({
                                ...answers,
                                [field.key]: e.target.value,
                              })
                            }
                            placeholder={`Enter ${field.label.toLowerCase()}`}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {!completedOrder && (
                  <button
                    type="button"
                    onClick={completeOrder}
                    disabled={completing}
                  >
                    {completing
                      ? 'Validating...'
                      : 'Complete & Validate Order'}
                  </button>
                )}

                {completedOrder && (
                  <div className="completion-section">
                    <h3>Completed Order</h3>

                    {Object.entries(completedOrder.completed_order).map(
                      ([key, value]) => (
                        <div className="detail" key={key}>
                          <span>{key.replaceAll('_', ' ')}</span>
                          <strong>{value}</strong>
                        </div>
                      )
                    )}

                    {completedOrder.validation_result.valid ? (
                      <>
                        <p className="success-message">
                          ✓ All demo validations passed. Ready for approval!
                        </p>

                        {submittedOrderId === null ? (
                          <button
                            type="button"
                            onClick={submitForApproval}
                            disabled={completing}
                          >
                            {completing
                              ? 'Submitting...'
                              : '✓ Submit for Approval'}
                          </button>
                        ) : (
                          <p className="success-message">
                            ✓ Order #{submittedOrderId} has been submitted
                            for approval.
                          </p>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="error-message">
                          Order still requires corrections.
                        </p>
                        {completedOrder.validation_result.errors.map(
                          (item, index) => (
                            <p className="error-message" key={index}>
                              {item}
                            </p>
                          )
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Connected Order History */}
        {activeSection === 'Order History' && (
          <section className="workspace">
            <div className="section-heading">
              <div>
                <span className="eyebrow">ORDER MANAGEMENT</span>
                <h2>Order History</h2>
                <p>
                  Search, filter and view service orders saved in the
                  VOXGUARD database.
                </p>
              </div>

              <button
                type="button"
                onClick={fetchOrders}
                disabled={ordersLoading}
              >
                {ordersLoading ? 'Refreshing...' : '↻ Refresh Orders'}
              </button>
            </div>

            <div className="stats order-history-stats">
              <div className="stat-card">
                <span>Total Orders</span>
                <h2>{orders.length}</h2>
                <small>Records returned by database</small>
              </div>

              <div className="stat-card">
                <span>Filtered Results</span>
                <h2>{filteredOrders.length}</h2>
                <small>Matching your search and filters</small>
              </div>
            </div>

            <div className="order-history-filters">
              <div className="customer-input-group">
                <label htmlFor="order-search">Search orders</label>
                <input
                  id="order-search"
                  type="text"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Search by customer name or order ID"
                />
              </div>

              <div className="customer-input-group">
                <label htmlFor="country-filter">Country</label>
                <select
                  id="country-filter"
                  value={countryFilter}
                  onChange={(e) => setCountryFilter(e.target.value)}
                >
                  <option value="All">All Countries</option>
                  {availableCountries.map((country) => (
                    <option key={country} value={country}>
                      {country}
                    </option>
                  ))}
                </select>
              </div>

              <div className="customer-input-group">
                <label htmlFor="status-filter">Order Status</label>
                <select
                  id="status-filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="All">All Statuses</option>
                  {[...new Set(orders.map((order) => order.status).filter(Boolean))].map(
                    (status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    )
                  )}
                </select>
              </div>
            </div>

            {ordersError && (
              <div className="error-message">
                {ordersError}
                <button type="button" onClick={fetchOrders}>
                  Try Again
                </button>
              </div>
            )}

            {ordersLoading ? (
              <div className="empty-state">
                <h3>Loading orders...</h3>
                <p>Retrieving saved orders from the database.</p>
              </div>
            ) : ordersError ? null : filteredOrders.length === 0 ? (
              <div className="empty-state">
                <h3>
                  {orders.length === 0
                    ? 'No saved orders found'
                    : 'No matching orders'}
                </h3>
                <p>
                  {orders.length === 0
                    ? 'Orders saved in the database will appear here.'
                    : 'Try changing your search term or filters.'}
                </p>
                {(orderSearch || countryFilter !== 'All' || statusFilter !== 'All') && (
                  <button
                    type="button"
                    onClick={() => {
                      setOrderSearch('')
                      setCountryFilter('All')
                      setStatusFilter('All')
                    }}
                  >
                    Clear Filters
                  </button>
                )}
              </div>
            ) : (
              <div className="order-history-list">
                {filteredOrders.map((order) => (
                  <div className="customer-order-card" key={order.id}>
                    <div className="customer-order-heading">
                      <strong>Order #{order.id}</strong>
                      <span>{order.status || 'Unknown'}</span>
                    </div>

                    <div className="customer-profile-grid">
                      <div className="detail">
                        <span>Customer</span>
                        <strong>{order.customer || 'Not available'}</strong>
                      </div>

                      <div className="detail">
                        <span>Country</span>
                        <strong>{order.country || 'Not available'}</strong>
                      </div>

                      <div className="detail">
                        <span>Number Quantity</span>
                        <strong>{order.number_quantity ?? 'Not available'}</strong>
                      </div>

                      <div className="detail">
                        <span>Service Profile</span>
                        <strong>{order.service_profile || 'Not available'}</strong>
                      </div>

                      <div className="detail">
                        <span>Customer ID</span>
                        <strong>{order.customer_id ?? 'Not available'}</strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Connected Approvals */}
        {activeSection === 'Approvals' && (
          <section className="workspace">
            <div className="section-heading">
              <div>
                <span className="eyebrow">ORDER GOVERNANCE</span>
                <h2>Approvals</h2>
                <p>
                  Review and manage service orders awaiting human approval.
                </p>
              </div>

              <button
                type="button"
                onClick={fetchApprovals}
                disabled={approvalsLoading}
              >
                {approvalsLoading ? 'Refreshing...' : '↻ Refresh'}
              </button>
            </div>

            <div className="stats">
              <div className="stat-card">
                <span>Pending Approvals</span>
                <h2>{pendingApprovals.length}</h2>
                <small>Awaiting your decision</small>
              </div>
            </div>

            {approvalMessage && (
              <div className="success-message">
                {approvalMessage}
              </div>
            )}

            {approvalsError && (
              <div className="error-message">
                {approvalsError}
              </div>
            )}

            {approvalsLoading ? (
              <div className="empty-state">
                <h3>Loading pending orders...</h3>
                <p>Retrieving orders awaiting approval.</p>
              </div>
            ) : pendingApprovals.length === 0 ? (
              <div className="empty-state">
                <h3>No pending approvals</h3>
                <p>
                  All submitted orders have been processed. New pending
                  orders will appear here.
                </p>
              </div>
            ) : (
              <div className="order-history-list">
                {pendingApprovals.map((order) => (
                  <div className="customer-order-card" key={order.id}>
                    <div className="customer-order-heading">
                      <strong>Order #{order.id}</strong>
                      <span>PENDING</span>
                    </div>

                    <div className="customer-profile-grid">
                      <div className="detail">
                        <span>Customer</span>
                        <strong>{order.customer}</strong>
                      </div>

                      <div className="detail">
                        <span>Country</span>
                        <strong>{order.country}</strong>
                      </div>

                      <div className="detail">
                        <span>Number Quantity</span>
                        <strong>{order.number_quantity}</strong>
                      </div>

                      <div className="detail">
                        <span>Service Profile</span>
                        <strong>{order.service_profile}</strong>
                      </div>

                      <div className="detail">
                        <span>Customer ID</span>
                        <strong>{order.customer_id ?? 'N/A'}</strong>
                      </div>
                    </div>

                    <div className="approval-actions">
                      <button
                        type="button"
                        onClick={() => updateApproval(order.id, 'approve')}
                        disabled={approvalActionLoading !== null}
                      >
                        {approvalActionLoading === `${order.id}-approve`
                          ? 'Approving...'
                          : '✓ Approve Order'}
                      </button>

                      <button
                        type="button"
                        className="reject-button"
                        onClick={() => updateApproval(order.id, 'reject')}
                        disabled={approvalActionLoading !== null}
                      >
                        {approvalActionLoading === `${order.id}-reject`
                          ? 'Rejecting...'
                          : '✕ Reject Order'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Activity Log */}
        {activeSection === 'Activity Log' && (
          <section className="workspace">
            <div className="section-heading">
              <div>
                <span className="eyebrow">SYSTEM AUDIT TRAIL</span>
                <h2>Activity Log</h2>
                <p>
                  Track order submissions, approvals and rejections
                  recorded by VOXGUARD.
                </p>
              </div>

              <button
                type="button"
                onClick={fetchActivities}
                disabled={activitiesLoading}
              >
                {activitiesLoading ? 'Refreshing...' : '↻ Refresh Activity'}
              </button>
            </div>

            <div className="stats">
              <div className="stat-card">
                <span>Total Activities</span>
                <h2>{activities.length}</h2>
                <small>Recorded system events</small>
              </div>

              <div className="stat-card">
                <span>Orders Submitted</span>
                <h2>
                  {
                    activities.filter(
                      (activity) =>
                        activity.event_type === 'ORDER_SUBMITTED'
                    ).length
                  }
                </h2>
                <small>Sent for approval</small>
              </div>

              <div className="stat-card">
                <span>Approval Decisions</span>
                <h2>
                  {
                    activities.filter((activity) =>
                      ['ORDER_APPROVED', 'ORDER_REJECTED'].includes(
                        activity.event_type
                      )
                    ).length
                  }
                </h2>
                <small>Approved or rejected</small>
              </div>
            </div>

            {activitiesError && (
              <div className="error-message">
                {activitiesError}
                <button
                  type="button"
                  onClick={fetchActivities}
                  disabled={activitiesLoading}
                >
                  Try Again
                </button>
              </div>
            )}

            {activitiesLoading ? (
              <div className="empty-state">
                <h3>Loading activity...</h3>
                <p>Retrieving recent system events.</p>
              </div>
            ) : activitiesError ? null : activities.length === 0 ? (
              <div className="empty-state">
                <h3>No activities recorded yet</h3>
                <p>
                  New order submissions and approval decisions will
                  appear here.
                </p>
              </div>
            ) : (
              <div className="order-history-list">
                {activities.map((activity) => (
                  <div className="customer-order-card" key={activity.id}>
                    <div className="customer-order-heading">
                      <strong>
                        {String(activity.event_type || 'ACTIVITY').replaceAll(
                          '_',
                          ' '
                        )}
                      </strong>
                      <span>{activity.status || 'RECORDED'}</span>
                    </div>

                    <p>{activity.description || 'System activity recorded.'}</p>

                    <div className="customer-profile-grid">
                      <div className="detail">
                        <span>Order ID</span>
                        <strong>
                          {activity.order_id
                            ? `#${activity.order_id}`
                            : 'N/A'}
                        </strong>
                      </div>

                      <div className="detail">
                        <span>Customer</span>
                        <strong>{activity.customer || 'N/A'}</strong>
                      </div>

                      <div className="detail">
                        <span>Country</span>
                        <strong>{activity.country || 'N/A'}</strong>
                      </div>

                      <div className="detail">
                        <span>Date &amp; Time</span>
                        <strong>
                          {activity.created_at
                            ? new Date(activity.created_at).toLocaleString()
                            : 'Not available'}
                        </strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        <footer>
          VOXGUARD © 2026 · Intelligent Workflow Validation Agent
        </footer>
      </main>
    </div>
  )
}

export default App
