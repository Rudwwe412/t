// API Configuration - автоматическое определение хоста
const API_BASE_URL = `${window.location.protocol}//${window.location.hostname}:${window.location.port || 5000}`;

// API Client class
class ApiClient {
    constructor() {
        this.baseURL = API_BASE_URL;
        this.token = localStorage.getItem('access_token');
    }

    // Get authorization headers
    getHeaders(includeAuth = true) {
        const headers = {
            'Content-Type': 'application/json',
        };

        if (includeAuth) {
            // Всегда проверяем актуальный токен из localStorage
            const currentToken = localStorage.getItem('access_token');
            if (currentToken) {
                this.token = currentToken;
                headers['Authorization'] = `Bearer ${currentToken}`;
            }
        }

        return headers;
    }

    // Generic request method
    async request(endpoint, options = {}) {
        const url = `${this.baseURL}${endpoint}`;
        const config = {
            headers: this.getHeaders(options.auth !== false),
            ...options,
        };

        try {
            const response = await fetch(url, config);

            // Handle rate limiting
            if (response.status === 429) {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.message || 'Превышен лимит запросов. Попробуйте позже.');
            }

            // Handle unauthorized - try to refresh token and retry
            if (response.status === 401) {
                const tokenRefreshed = await this.handleUnauthorized();
                if (tokenRefreshed && options.retryCount === undefined) {
                    // Retry the request once with the new token
                    const retryOptions = { ...options, retryCount: 1 };
                    retryOptions.headers = this.getHeaders(retryOptions.auth !== false);
                    return this.request(endpoint, retryOptions);
                }
                throw new Error('Необходима авторизация');
            }

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.message || `HTTP error! status: ${response.status}`);
            }

            // Handle empty responses
            const contentType = response.headers.get('content-type');
            if (contentType && contentType.includes('application/json')) {
                return await response.json();
            }

            return await response.text();
        } catch (error) {
            console.error('API request failed:', error);
            throw error;
        }
    }

    // Handle unauthorized responses
    async handleUnauthorized() {
        // Try to refresh token first
        const refreshToken = localStorage.getItem('refresh_token');
        if (refreshToken) {
            try {
                const response = await this.refreshToken(refreshToken);
                if (response && response.access) {
                    this.setToken(response.access);
                    return true; // Token refreshed successfully
                }
            } catch (error) {
                console.log('Token refresh failed:', error);
            }
        }

        // If refresh failed, logout
        this.token = null;
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('user');

        // Dispatch event for UI updates
        window.dispatchEvent(new CustomEvent('auth:logout'));
        return false;
    }

    // Refresh access token using refresh token
    async refreshToken(refreshToken) {
        try {
            const response = await fetch(`${this.baseURL}/auth/refresh`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ refresh: refreshToken }),
            });

            if (response.ok) {
                return await response.json();
            }
            return null;
        } catch (error) {
            console.error('Token refresh request failed:', error);
            return null;
        }
    }

    // Set authentication token
    setToken(token) {
        this.token = token;
        localStorage.setItem('access_token', token);
        // Update the token in memory for immediate use
        this.token = token;
    }

    // Authentication methods
    async login(email, password) {
        const response = await this.request('/auth/login', {
            method: 'POST',
            auth: false,
            body: JSON.stringify({ email, password }),
        });

        if (response.access) {
            this.setToken(response.access);
            localStorage.setItem('refresh_token', response.refresh);
            localStorage.setItem('user', JSON.stringify(response.user));
        }

        return response;
    }

    async logout() {
        // Clear tokens
        this.token = null;
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('user');

        // Dispatch logout event
        window.dispatchEvent(new CustomEvent('auth:logout'));
    }

    async getMe() {
        return await this.request('/auth/me');
    }

    // Products methods
    async getProducts(params = {}) {
        // Переключаемся на новый API для получения вариантов товаров
        return await this.getProductVariants(params);
    }

    async getProductVariants(params = {}) {
        const searchParams = new URLSearchParams();

        if (params.q) searchParams.append('search', params.q);
        if (params.sort) searchParams.append('sort', params.sort);
        if (params.category) searchParams.append('category', params.category);
        if (params.subcategory) searchParams.append('subcategory', params.subcategory);
        if (params.min_price) searchParams.append('min_price', params.min_price);
        if (params.max_price) searchParams.append('max_price', params.max_price);
        if (params.page) searchParams.append('page', params.page);
        if (params.limit) searchParams.append('limit', params.limit);

        const queryString = searchParams.toString();
        const endpoint = `/api/v1/catalog/variants${queryString ? '?' + queryString : ''}`;

        return await this.request(endpoint, { auth: false });
    }

    async getOldProducts(params = {}) {
        const searchParams = new URLSearchParams();

        if (params.q) searchParams.append('q', params.q);
        if (params.sort) searchParams.append('sort', params.sort);
        if (params.category) searchParams.append('category', params.category);
        if (params.min_price) searchParams.append('min_price', params.min_price);
        if (params.max_price) searchParams.append('max_price', params.max_price);
        if (params.page) searchParams.append('page', params.page);
        if (params.limit) searchParams.append('limit', params.limit);

        const queryString = searchParams.toString();
        const endpoint = `/api/v1/catalog/products${queryString ? '?' + queryString : ''}`;

        return await this.request(endpoint, { auth: false });
    }

    async getProduct(handle) {
        // Попробуем найти товар через catalog variants API
        try {
            const response = await this.request('/api/v1/catalog/products', { auth: false });
            const product = response.products?.find(p => p.handle === handle);
            if (product) {
                return product;
            }
            // Если не найден в products, попробуем variants
            const variantsResponse = await this.request('/api/v1/catalog/variants', { auth: false });
            const variant = variantsResponse.variants?.find(v => v.product_handle === handle);
            if (variant) {
                return variant;
            }
            throw new Error(`Product with handle "${handle}" not found`);
        } catch (error) {
            console.error('Error in getProduct:', error);
            throw error;
        }
    }

    async getProductPriceTrend(handle) {
        return await this.request(`/api/v1/products/${handle}/price-trend`, { auth: false });
    }

    // Orders methods
    async createOrder(items, idempotencyKey) {
        return await this.request('/api/v1/orders', {
            method: 'POST',
            body: JSON.stringify({
                items,
                idempotency_key: idempotencyKey,
            }),
        });
    }

    async getMyOrders(params = {}) {
        const searchParams = new URLSearchParams();

        if (params.status) searchParams.append('status', params.status);
        if (params.page) searchParams.append('page', params.page);

        const queryString = searchParams.toString();
        const endpoint = `/api/v1/orders/my${queryString ? '?' + queryString : ''}`;

        return await this.request(endpoint);
    }

    async cancelOrder(orderId) {
        return await this.request(`/api/v1/orders/${orderId}/cancel`, {
            method: 'POST',
        });
    }

    // Payment methods
    async initPayment(orderId) {
        return await this.request('/api/v1/payments/service-fee/init', {
            method: 'POST',
            body: JSON.stringify({ order_id: orderId }),
        });
    }

    // Wishlist methods
    async getWishlist() {
        return await this.request('/api/v1/wishlist');
    }

    async addToWishlist(variantId) {
        return await this.request('/api/v1/wishlist/add', {
            method: 'POST',
            body: JSON.stringify({ variant_id: variantId }),
        });
    }

    async removeFromWishlist(variantId) {
        return await this.request(`/api/v1/wishlist/remove/${variantId}`, {
            method: 'DELETE',
        });
    }

    async checkWishlistStatus(variantId) {
        return await this.request(`/api/v1/wishlist/check/${variantId}`);
    }

    async clearWishlist() {
        return await this.request('/api/v1/wishlist/clear', {
            method: 'POST',
        });
    }
}

// Create global API instance
window.api = new ApiClient();

// Utility functions for common API operations
window.apiUtils = {
    // Format price for display
    formatPrice(price) {
        return new Intl.NumberFormat('ru-RU', {
            style: 'currency',
            currency: 'RUB',
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
        }).format(price);
    },

    // Format date for display
    formatDate(dateString) {
        return new Date(dateString).toLocaleDateString('ru-RU', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    },

    // Generate idempotency key
    generateIdempotencyKey() {
        return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    },

    // Show notification
    showNotification(message, type = 'info') {
        // Create notification element
        const notification = document.createElement('div');
        notification.className = `notification notification-${type}`;
        notification.innerHTML = `
            <div class="notification-content">
                <i class="fas fa-${this.getNotificationIcon(type)}"></i>
                <span>${message}</span>
                <button class="notification-close" onclick="this.parentElement.parentElement.remove()">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;

        // Add styles if not exists
        if (!document.getElementById('notification-styles')) {
            const styles = document.createElement('style');
            styles.id = 'notification-styles';
            styles.textContent = `
                .notification {
                    position: fixed;
                    top: 20px;
                    right: 20px;
                    background: white;
                    border-radius: 8px;
                    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
                    z-index: 10000;
                    animation: slideInRight 0.3s ease;
                    max-width: 400px;
                }

                .notification-content {
                    display: flex;
                    align-items: center;
                    padding: 16px;
                    gap: 12px;
                }

                .notification-success { border-left: 4px solid #28a745; }
                .notification-error { border-left: 4px solid #dc3545; }
                .notification-warning { border-left: 4px solid #ffc107; }
                .notification-info { border-left: 4px solid #17a2b8; }

                .notification-close {
                    background: none;
                    border: none;
                    cursor: pointer;
                    margin-left: auto;
                    padding: 4px;
                    border-radius: 4px;
                    color: #6c757d;
                }

                .notification-close:hover {
                    background: #f8f9fa;
                }

                @keyframes slideInRight {
                    from {
                        transform: translateX(100%);
                        opacity: 0;
                    }
                    to {
                        transform: translateX(0);
                        opacity: 1;
                    }
                }
            `;
            document.head.appendChild(styles);
        }

        // Add to page
        document.body.appendChild(notification);

        // Auto remove after 5 seconds
        setTimeout(() => {
            if (notification.parentElement) {
                notification.remove();
            }
        }, 5000);
    },

    getNotificationIcon(type) {
        const icons = {
            success: 'check-circle',
            error: 'exclamation-circle',
            warning: 'exclamation-triangle',
            info: 'info-circle',
        };
        return icons[type] || icons.info;
    },

    // Handle API errors
    handleApiError(error) {
        console.error('API Error:', error);

        if (error.message.includes('Превышен лимит запросов')) {
            this.showNotification('Слишком много запросов. Попробуйте через минуту.', 'warning');
        } else if (error.message.includes('авторизация')) {
            this.showNotification('Необходимо войти в аккаунт', 'error');
        } else if (error.message.includes('сеть') || error.message.includes('fetch')) {
            this.showNotification('Проблемы с подключением к серверу', 'error');
        } else {
            this.showNotification(error.message || 'Произошла ошибка', 'error');
        }
    },

    // Debounce function for search
    debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => {
                clearTimeout(timeout);
                func(...args);
            };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    },

    // Throttle function for scroll events
    throttle(func, limit) {
        let inThrottle;
        return function(...args) {
            if (!inThrottle) {
                func.apply(this, args);
                inThrottle = true;
                setTimeout(() => inThrottle = false, limit);
            }
        };
    }
};

// Initialize API error handling
window.addEventListener('unhandledrejection', (event) => {
    if (event.reason && event.reason.message) {
        window.apiUtils.handleApiError(event.reason);
    }
});

console.log('API client initialized');