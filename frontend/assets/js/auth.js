// Authentication manager
class AuthManager {
    constructor() {
        this.currentUser = null;
        this.tokenRefreshInterval = null;
        this.initializeAuth();
        this.setupEventListeners();
        this.setupTokenRefresh();
    }

    // Initialize authentication state
    initializeAuth() {
        // Проверяем, изменился ли домен (localhost <-> 127.0.0.1)
        const savedDomain = localStorage.getItem('auth_domain');
        const currentDomain = `${window.location.protocol}//${window.location.hostname}:${window.location.port || 5000}`;

        if (savedDomain && savedDomain !== currentDomain) {
            // Очищаем токены при смене домена
            console.log('Domain changed, clearing tokens');
            localStorage.removeItem('access_token');
            localStorage.removeItem('refresh_token');
            localStorage.removeItem('user');
        }
        localStorage.setItem('auth_domain', currentDomain);

        const user = localStorage.getItem('user');
        const token = localStorage.getItem('access_token');

        if (user && token) {
            try {
                this.currentUser = JSON.parse(user);
                // Update API client token
                if (window.api) {
                    window.api.setToken(token);
                }
                this.updateUI();
                this.verifyToken();
            } catch (error) {
                console.error('Failed to parse user data:', error);
                // Очищаем данные вместо полного logout чтобы избежать каскадных ошибок
                localStorage.removeItem('access_token');
                localStorage.removeItem('refresh_token');
                localStorage.removeItem('user');
                this.currentUser = null;
                this.updateUI();
            }
        } else {
            this.updateUI();
        }
    }

    // Setup event listeners
    setupEventListeners() {
        // Listen for logout events
        window.addEventListener('auth:logout', () => {
            this.currentUser = null;
            this.clearTokenRefresh();
            this.updateUI();
        });

        // Listen for login events
        window.addEventListener('auth:login', (event) => {
            this.currentUser = event.detail.user;
            this.startTokenRefresh();
            this.updateUI();
        });

        // Listen for page visibility changes to refresh token when user returns
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && this.isAuthenticated()) {
                this.refreshTokenIfNeeded();
            }
        });

        // Listen for focus events to refresh token when user returns to tab
        window.addEventListener('focus', () => {
            if (this.isAuthenticated()) {
                this.refreshTokenIfNeeded();
            }
        });
    }

    // Setup automatic token refresh
    setupTokenRefresh() {
        if (this.isAuthenticated()) {
            this.startTokenRefresh();
        }
    }

    // Start periodic token refresh
    startTokenRefresh() {
        this.clearTokenRefresh();

        // Check token refresh every 12 hours (half of 24-hour token lifetime)
        this.tokenRefreshInterval = setInterval(() => {
            this.refreshTokenIfNeeded();
        }, 12 * 60 * 60 * 1000); // 12 hours in milliseconds
    }

    // Clear token refresh interval
    clearTokenRefresh() {
        if (this.tokenRefreshInterval) {
            clearInterval(this.tokenRefreshInterval);
            this.tokenRefreshInterval = null;
        }
    }

    // Refresh token if needed
    async refreshTokenIfNeeded() {
        const refreshToken = localStorage.getItem('refresh_token');
        if (!refreshToken) {
            return;
        }

        try {
            const newTokens = await window.api.refreshToken(refreshToken);
            if (newTokens && newTokens.access) {
                window.api.setToken(newTokens.access);
                console.log('Token refreshed automatically');
            }
        } catch (error) {
            console.error('Automatic token refresh failed:', error);
        }
    }

    // Verify token is still valid
    async verifyToken() {
        try {
            const userData = await window.api.getMe();
            this.currentUser = userData;
            this.updateUI();
        } catch (error) {
            console.error('Token verification failed:', error);
            this.logout();
        }
    }

    // Update UI based on authentication state
    updateUI() {
        const authButtons = document.getElementById('authButtons');
        const userMenu = document.getElementById('userMenu');
        const userName = document.getElementById('userName');
        const mobileAuthBtn = document.getElementById('mobileAuthBtn');

        // Проверяем что элементы существуют перед обращением к ним
        if (!authButtons || !userMenu) {
            console.log('Auth UI elements not found on this page');
            return;
        }

        if (this.currentUser) {
            // User is logged in
            authButtons.style.display = 'none';
            userMenu.style.display = 'flex';
            if (mobileAuthBtn) {
                mobileAuthBtn.style.display = 'none';
            }
            if (userName) {
                userName.textContent = this.currentUser.email.split('@')[0];
            }
        } else {
            // User is not logged in
            authButtons.style.display = 'flex';
            userMenu.style.display = 'none';
            if (mobileAuthBtn) {
                mobileAuthBtn.style.display = 'flex';
            }
        }
    }

    // Check if user is authenticated
    isAuthenticated() {
        return !!this.currentUser && !!localStorage.getItem('access_token');
    }

    // Get current user
    getCurrentUser() {
        return this.currentUser;
    }

    // Get access token
    getToken() {
        return localStorage.getItem('access_token');
    }

    // Login user
    async login(email, password) {
        try {
            const response = await window.api.login(email, password);

            this.currentUser = response.user;

            // Dispatch login event
            window.dispatchEvent(new CustomEvent('auth:login', {
                detail: { user: response.user }
            }));

            this.updateUI();
            window.apiUtils.showNotification('Успешно авторизованы!', 'success');

            return response;
        } catch (error) {
            window.apiUtils.showNotification('Ошибка входа: ' + error.message, 'error');
            throw error;
        }
    }

    // Logout user
    async logout() {
        try {
            await window.api.logout();
            this.currentUser = null;
            this.clearTokenRefresh();
            this.updateUI();
            window.apiUtils.showNotification('Вы вышли из аккаунта', 'info');
        } catch (error) {
            console.error('Logout error:', error);
            // Still clear local state even if API call fails
            this.currentUser = null;
            localStorage.removeItem('access_token');
            localStorage.removeItem('refresh_token');
            localStorage.removeItem('user');
            this.clearTokenRefresh();
            this.updateUI();
        }
    }

    // Check if user has specific roles
    hasRole(role) {
        return this.currentUser && this.currentUser.roles && this.currentUser.roles.includes(role);
    }

    // Check if user is admin
    isAdmin() {
        return this.hasRole('admin');
    }

    // Require authentication for actions
    requireAuth(callback) {
        if (this.isAuthenticated()) {
            callback();
        } else {
            window.apiUtils.showNotification('Необходимо войти в аккаунт', 'warning');
            showLoginModal();
        }
    }
}

// Initialize global auth manager
window.auth = new AuthManager();

// Modal management functions
function showLoginModal() {
    const modal = document.getElementById('loginModal');
    const overlay = document.getElementById('overlay');

    modal.classList.add('show');
    overlay.classList.add('show');

    // Focus on email input
    setTimeout(() => {
        const emailInput = document.getElementById('loginEmail');
        if (emailInput) emailInput.focus();
    }, 100);
}

function showRegisterModal() {
    const modal = document.getElementById('registerModal');
    const overlay = document.getElementById('overlay');

    modal.classList.add('show');
    overlay.classList.add('show');

    // Focus on name input
    setTimeout(() => {
        const nameInput = document.getElementById('registerName');
        if (nameInput) nameInput.focus();
    }, 100);
}

function showVipModal() {
    const modal = document.getElementById('vipModal');
    const overlay = document.getElementById('overlay');

    modal.classList.add('show');
    overlay.classList.add('show');
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    const overlay = document.getElementById('overlay');

    modal.classList.remove('show');
    overlay.classList.remove('show');

    // Clear form data
    const form = modal.querySelector('form');
    if (form) form.reset();
}

// Handle login form submission
async function handleLogin(event) {
    event.preventDefault();

    const email = document.getElementById('loginEmail').value;
    const password = document.getElementById('loginPassword').value;

    try {
        await window.auth.login(email, password);
        closeModal('loginModal');
    } catch (error) {
        // Error is already shown by auth manager
        console.error('Login failed:', error);
    }
}

// Handle register form submission
async function handleRegister(event) {
    event.preventDefault();

    const name = document.getElementById('registerName').value;
    const email = document.getElementById('registerEmail').value;
    const password = document.getElementById('registerPassword').value;

    // TODO: Implement registration API endpoint
    window.apiUtils.showNotification('Регистрация временно недоступна', 'warning');
}

// User menu functions
function toggleUserDropdown() {
    const dropdown = document.getElementById('userDropdown');
    dropdown.classList.toggle('show');
}

function showProfile() {
    toggleUserDropdown();
    window.location.href = '/profile';
}

function showOrders() {
    if (window.auth.isAuthenticated()) {
        // Redirect to orders page
        window.location.href = '/orders';
    } else {
        showLoginModal();
    }
    toggleUserDropdown();
}

function logout() {
    window.auth.logout();
    toggleUserDropdown();
}

// Load user orders
async function loadUserOrders() {
    try {
        const orders = await window.api.getMyOrders();
        showOrdersModal(orders);
    } catch (error) {
        window.apiUtils.handleApiError(error);
    }
}

// Show orders modal
function showOrdersModal(orders) {
    // Create orders modal dynamically
    const modalHTML = `
        <div id="ordersModal" class="modal show">
            <div class="modal-content" style="max-width: 800px;">
                <div class="modal-header">
                    <h2>Мои заказы</h2>
                    <button class="close-btn" onclick="closeModal('ordersModal')">&times;</button>
                </div>
                <div class="orders-content">
                    ${orders.length > 0 ? orders.map(order => `
                        <div class="order-item">
                            <div class="order-header">
                                <span class="order-id">Заказ #${order.id}</span>
                                <span class="order-status status-${order.status.toLowerCase()}">${getStatusText(order.status)}</span>
                            </div>
                            <div class="order-details">
                                <p>Дата: ${window.apiUtils.formatDate(order.created_at)}</p>
                                <p>Сумма: ${window.apiUtils.formatPrice(order.total_supplier_price_rub)}</p>
                                <p>Услуги: ${window.apiUtils.formatPrice(order.service_fee_total_rub)}</p>
                            </div>
                            ${order.status === 'CREATED' ? `
                                <button class="btn btn-outline btn-sm" onclick="cancelOrder(${order.id})">
                                    Отменить заказ
                                </button>
                            ` : ''}
                        </div>
                    `).join('') : '<p class="no-orders">У вас пока нет заказов</p>'}
                </div>
            </div>
        </div>
    `;

    // Remove existing orders modal
    const existingModal = document.getElementById('ordersModal');
    if (existingModal) {
        existingModal.remove();
    }

    // Add modal to page
    document.body.insertAdjacentHTML('beforeend', modalHTML);

    // Add styles for orders modal
    if (!document.getElementById('orders-modal-styles')) {
        const styles = document.createElement('style');
        styles.id = 'orders-modal-styles';
        styles.textContent = `
            .orders-content {
                max-height: 60vh;
                overflow-y: auto;
            }

            .order-item {
                border: 1px solid #e9ecef;
                border-radius: 8px;
                padding: 16px;
                margin-bottom: 16px;
            }

            .order-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 12px;
            }

            .order-id {
                font-weight: 600;
                color: #2c3e50;
            }

            .order-status {
                padding: 4px 8px;
                border-radius: 4px;
                font-size: 12px;
                font-weight: 500;
                text-transform: uppercase;
            }

            .status-created { background: #ffc107; color: #856404; }
            .status-awaiting_payment { background: #17a2b8; color: white; }
            .status-paid { background: #28a745; color: white; }
            .status-cancelled { background: #dc3545; color: white; }
            .status-fulfilled { background: #6f42c1; color: white; }

            .order-details p {
                margin: 4px 0;
                color: #6c757d;
                font-size: 14px;
            }

            .no-orders {
                text-align: center;
                color: #6c757d;
                padding: 40px 0;
            }
        `;
        document.head.appendChild(styles);
    }
}

// Get status text in Russian
function getStatusText(status) {
    const statusMap = {
        'CREATED': 'Создан',
        'PENDING': 'Ожидает подтверждения',
        'AWAITING_CONFIRMATION': 'Ожидает подтверждения',
        'AWAITING_PAYMENT': 'Ожидает оплаты',
        'PAID': 'Оплачен',
        'CANCELLED': 'Отменен',
        'AUTO_CANCELLED': 'Автоотменен',
        'FULFILLED': 'Выполнен'
    };
    return statusMap[status] || status;
}

// Cancel order
async function cancelOrder(orderId) {
    if (confirm('Вы уверены, что хотите отменить заказ?')) {
        try {
            await window.api.cancelOrder(orderId);
            window.apiUtils.showNotification('Заказ отменен', 'success');

            // Reload orders
            closeModal('ordersModal');
            setTimeout(() => {
                loadUserOrders();
            }, 500);
        } catch (error) {
            window.apiUtils.handleApiError(error);
        }
    }
}

// Close dropdowns when clicking outside
document.addEventListener('click', (event) => {
    const dropdown = document.getElementById('userDropdown');
    const dropdownBtn = event.target.closest('.dropdown-btn');

    if (dropdown && !dropdownBtn && !dropdown.contains(event.target)) {
        dropdown.classList.remove('show');
    }
});

// Close modals when clicking overlay
document.addEventListener('click', (event) => {
    if (event.target.classList.contains('overlay')) {
        const modals = document.querySelectorAll('.modal.show');
        modals.forEach(modal => {
            modal.classList.remove('show');
        });
        event.target.classList.remove('show');
    }
});

// Handle keyboard shortcuts
document.addEventListener('keydown', (event) => {
    // Escape key closes modals
    if (event.key === 'Escape') {
        const openModals = document.querySelectorAll('.modal.show');
        openModals.forEach(modal => {
            modal.classList.remove('show');
        });

        const overlay = document.getElementById('overlay');
        if (overlay) {
            overlay.classList.remove('show');
        }
    }
});

console.log('Auth manager initialized');