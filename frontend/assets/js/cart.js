class CartManager {
    constructor() {
        this.items = [];
        this.isOpen = false;
        this.totalPrice = 0;
        this.totalCommission = 0;
        this.grandTotal = 0;
        this.hasSubscription = false;
        this.localStorageKey = 'localCart';
        this.initializeCart();
        this.setupEventListeners();
    }

    setupEventListeners() {
        window.addEventListener('auth:login', () => {
            this.migrateLocalCartToServer();
        });

        window.addEventListener('auth:logout', () => {
            this.loadLocalCart();
        });
    }

    async loadCartFromServer() {
        if (!window.auth.isAuthenticated()) {
            this.loadLocalCart();
            return;
        }

        try {
            const response = await fetch('/api/v1/cart', {
                headers: {
                    'Authorization': `Bearer ${window.auth.getToken()}`
                }
            });

            if (!response.ok) {
                throw new Error('Failed to load cart');
            }

            const data = await response.json();
            this.items = data.items || [];
            this.totalPrice = data.total_price || 0;
            this.totalCommission = data.total_commission || 0;
            this.grandTotal = data.grand_total || 0;
            this.hasSubscription = data.has_subscription || false;
            this.updateCartUI();

        } catch (error) {
            console.error('Error loading cart:', error);
        }
    }

    loadLocalCart() {
        const localData = localStorage.getItem(this.localStorageKey);
        if (localData) {
            try {
                this.items = JSON.parse(localData);
                this.calculateLocalTotals();
            } catch (e) {
                this.items = [];
            }
        } else {
            this.items = [];
        }
        this.updateCartUI();
    }

    saveLocalCart() {
        localStorage.setItem(this.localStorageKey, JSON.stringify(this.items));
        this.calculateLocalTotals();
        this.updateCartUI();
    }

    calculateLocalTotals() {
        this.totalPrice = this.items.reduce((sum, item) => sum + (item.unit_price * item.qty), 0);
        this.totalCommission = 0;
        this.grandTotal = this.totalPrice;
    }

    async migrateLocalCartToServer() {
        const localData = localStorage.getItem(this.localStorageKey);
        if (!localData) {
            await this.loadCartFromServer();
            return;
        }

        try {
            const localItems = JSON.parse(localData);
            for (const item of localItems) {
                await fetch('/api/v1/cart/add', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${window.auth.getToken()}`
                    },
                    body: JSON.stringify({
                        variant_id: item.variant_id,
                        qty: item.qty
                    })
                });
            }
            localStorage.removeItem(this.localStorageKey);
            await this.loadCartFromServer();
        } catch (error) {
            console.error('Error migrating cart:', error);
            await this.loadCartFromServer();
        }
    }

    initializeCart() {
        if (window.auth.isAuthenticated()) {
            this.loadCartFromServer();
        } else {
            this.loadLocalCart();
        }
    }

    async addItem(product, variantId, quantity = 1) {
        if (!window.auth.isAuthenticated()) {
            // Создаем уникальный ключ включающий все характеристики товара
            const characteristics = [
                product.memory || '',
                product.color || '',
                product.sim_type || '',
                product.display_name || product.name || ''
            ].join('_');
            const productKey = `${variantId}_${product.id || 'unknown'}_${characteristics}`;

            const existingItem = this.items.find(item =>
                item.product_key === productKey
            );

            if (existingItem) {
                existingItem.qty += quantity;
            } else {
                const unitPrice = product.price || product.min_price_rub || 0;
                const displayName = product.display_name || product.name || 'Товар';

                this.items.push({
                    variant_id: variantId,
                    product_key: productKey,
                    product_name: product.base_name || product.name || 'Товар',
                    brand: product.brand || '',
                    display_name: displayName,
                    handle: product.handle || '',
                    unit_price: unitPrice,
                    qty: quantity,
                    image_url: product.image_url || null,
                    commission_text: 'от 0,5%',
                    commission: 0 // Для неавторизованных пользователей точную комиссию не показываем
                });
            }
            this.saveLocalCart();
            this.showAddedNotification(displayName);
            this.open();
            return;
        }

        try {
            const response = await fetch('/api/v1/cart/add', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${window.auth.getToken()}`
                },
                body: JSON.stringify({
                    variant_id: variantId,
                    qty: quantity
                })
            });

            if (!response.ok) {
                throw new Error('Failed to add to cart');
            }

            await this.loadCartFromServer();
            this.showAddedNotification(product.name || 'Товар');
            this.open();

        } catch (error) {
            console.error('Error adding to cart:', error);
            window.apiUtils.showNotification('Ошибка при добавлении в корзину', 'error');
        }
    }

    async removeItem(itemId) {
        if (!window.auth.isAuthenticated()) {
            const index = this.items.findIndex(item =>
                item.product_key === itemId
            );
            if (index > -1) {
                this.items.splice(index, 1);
                this.saveLocalCart();
            }
            return;
        }

        try {
            const response = await fetch(`/api/v1/cart/remove/${itemId}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${window.auth.getToken()}`
                }
            });

            if (!response.ok) {
                throw new Error('Failed to remove from cart');
            }

            await this.loadCartFromServer();

        } catch (error) {
            console.error('Error removing from cart:', error);
            window.apiUtils.showNotification('Ошибка при удалении из корзины', 'error');
        }
    }

    async updateQuantity(itemId, quantity) {
        if (!window.auth.isAuthenticated()) {
            const item = this.items.find(item =>
                item.product_key === itemId
            );
            if (item) {
                if (quantity <= 0) {
                    const index = this.items.findIndex(item =>
                        item.product_key === itemId
                    );
                    this.items.splice(index, 1);
                } else {
                    item.qty = quantity;
                }
                this.saveLocalCart();
            }
            return;
        }

        try {
            const response = await fetch(`/api/v1/cart/update/${itemId}`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${window.auth.getToken()}`
                },
                body: JSON.stringify({ qty: quantity })
            });

            if (!response.ok) {
                throw new Error('Failed to update quantity');
            }

            await this.loadCartFromServer();

        } catch (error) {
            console.error('Error updating quantity:', error);
            window.apiUtils.showNotification('Ошибка при обновлении количества', 'error');
        }
    }

    getTotal() {
        return this.totalPrice;
    }

    async addProduct(productHandle, quantity = 1) {
        try {
            const response = await fetch(`/api/v1/products/${productHandle}`);
            const product = await response.json();

            if (!product || !product.variants || product.variants.length === 0) {
                console.error('Product not found or has no variants');
                return;
            }

            const firstVariant = product.variants[0];
            await this.addItem(product, firstVariant.id, quantity);

        } catch (error) {
            console.error('Error adding product to cart:', error);
        }
    }

    getItemsCount() {
        return this.items.reduce((count, item) => count + item.qty, 0);
    }

    async clearCart() {
        if (!window.auth.isAuthenticated()) {
            this.items = [];
            this.saveLocalCart();
            return;
        }

        try {
            const response = await fetch('/api/v1/cart/clear', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${window.auth.getToken()}`
                }
            });

            if (!response.ok) {
                throw new Error('Failed to clear cart');
            }

            await this.loadCartFromServer();

        } catch (error) {
            console.error('Error clearing cart:', error);
            window.apiUtils.showNotification('Ошибка при очистке корзины', 'error');
        }
    }

    updateCartUI() {
        this.updateCartCount();
        this.updateCartContent();
        this.updateCartTotal();
        this.updateCheckoutButton();
    }

    updateCartCount() {
        const count = this.getItemsCount();

        // Update desktop cart count
        const cartCount = document.getElementById('cartCount');
        if (cartCount) {
            cartCount.textContent = count;
            cartCount.style.display = count > 0 ? 'flex' : 'none';
        }

        // Update mobile cart count
        const mobileCartCount = document.getElementById('mobileCartCount');
        if (mobileCartCount) {
            mobileCartCount.textContent = count;
            mobileCartCount.style.display = count > 0 ? 'flex' : 'none';
        }
    }

    updateCartContent() {
        const cartContent = document.getElementById('cartContent');
        if (!cartContent) return;

        if (this.items.length === 0) {
            cartContent.innerHTML = `
                <div class="empty-cart">
                    <i class="fas fa-shopping-cart"></i>
                    <p>Корзина пуста</p>
                </div>
            `;
        } else {
            cartContent.innerHTML = this.items.map(item => {
                const displayName = item.display_name || item.product_name;
                const brand = item.brand ? `${item.brand} ` : '';
                const fullName = `${brand}${displayName}`;
                const imageHtml = item.image_url
                    ? `<img src="${item.image_url}" alt="${displayName}" />`
                    : `<i class="fas fa-mobile-alt"></i>`;
                const itemIdent = window.auth.isAuthenticated() ? item.id : item.product_key;
                const itemTotal = item.unit_price * item.qty;
                const itemCommission = item.commission ? (item.commission * item.qty) : 0;

                return `
                    <div class="cart-item">
                        <div class="cart-item-image">
                            ${imageHtml}
                        </div>
                        <div class="cart-item-info">
                            <div class="cart-item-name" title="${fullName}">${fullName}</div>
                            <div class="cart-item-details">
                                ${item.qty === 1 ? '' : `<div class="cart-item-price">Цена за шт: ${window.apiUtils.formatPrice(item.unit_price)}</div>`}
                                ${item.commission_text ? `<div class="cart-item-commission">Услуги: ${item.commission_text}</div>` :
                                  itemCommission > 0 ? `<div class="cart-item-commission">Услуги: + ${window.apiUtils.formatPrice(item.commission)}</div>` : ''}
                                <div class="cart-item-total">Товар: ${window.apiUtils.formatPrice(itemTotal)}</div>
                            </div>
                            <div class="cart-item-controls">
                                <button class="quantity-btn" onclick="cart.updateQuantity(${itemIdent}, ${item.qty - 1})">
                                    <i class="fas fa-minus"></i>
                                </button>
                                <span class="quantity">${item.qty}</span>
                                <button class="quantity-btn" onclick="cart.updateQuantity(${itemIdent}, ${item.qty + 1})">
                                    <i class="fas fa-plus"></i>
                                </button>
                                <button class="remove-item" onclick="cart.removeItem(${itemIdent})" title="Удалить">
                                    <i class="fas fa-trash"></i>
                                </button>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    updateCartTotal() {
        const cartCommissionElement = document.getElementById('cartCommission');
        const cartGrandTotalElement = document.getElementById('cartGrandTotal');

        if (cartCommissionElement) {
            cartCommissionElement.textContent = window.apiUtils.formatPrice(this.totalCommission);
        }

        if (cartGrandTotalElement) {
            cartGrandTotalElement.textContent = window.apiUtils.formatPrice(this.grandTotal);
        }

        const cartFooter = document.querySelector('.cart-footer');
        if (cartFooter && this.items.length > 0) {
            const existingSummary = cartFooter.querySelector('.cart-summary');
            if (!existingSummary) {
                const summaryHTML = `
                    <div class="cart-summary">
                        <div class="cart-summary-row">
                            <span>Услуги:</span>
                            <span id="cartCommission" class="cart-commission-amount">${window.apiUtils.formatPrice(this.totalCommission)}</span>
                        </div>
                        <div class="cart-commission-info">
                            <small>
                                <i class="fas fa-info-circle"></i>
                                ${this.hasSubscription ?
                                    'Услуги по тарифу подписки' :
                                    'Услуги от 0,5% до 2,5% - снижается на 0,5% за каждый оплаченный товар'}
                            </small>
                        </div>
                        <div class="cart-summary-row cart-grand-total">
                            <strong>Итого:</strong>
                            <strong id="cartGrandTotal">${window.apiUtils.formatPrice(this.grandTotal)}</strong>
                        </div>
                        ${this.hasSubscription ? '<div class="cart-subscription-badge"><i class="fas fa-star"></i> Подписка активна</div>' : ''}
                    </div>
                `;
                cartFooter.insertAdjacentHTML('afterbegin', summaryHTML);
            }
        }
    }

    updateCheckoutButton() {
        const checkoutBtn = document.querySelector('.cart-footer button[onclick="proceedToCheckout()"]');
        if (checkoutBtn) {
            if (!window.auth.isAuthenticated()) {
                checkoutBtn.innerHTML = '<i class="fas fa-sign-in-alt"></i> Авторизация!';
                checkoutBtn.className = 'btn btn-warning btn-full';
            } else {
                checkoutBtn.innerHTML = 'Оформить заказ';
                checkoutBtn.className = 'btn btn-primary btn-full';
            }
        }
    }

    showAddedNotification(productName) {
        window.apiUtils.showNotification(`${productName} добавлен в корзину`, 'success');
    }

    toggle() {
        const cartSidebar = document.getElementById('cartSidebar');
        const overlay = document.getElementById('overlay');

        if (!cartSidebar) return;

        this.isOpen = !this.isOpen;

        if (this.isOpen) {
            cartSidebar.classList.add('open');
            overlay.classList.add('show');
            this.loadCartFromServer();
        } else {
            cartSidebar.classList.remove('open');
            overlay.classList.remove('show');
        }
    }

    open() {
        if (!this.isOpen) {
            this.toggle();
        }
    }

    close() {
        if (this.isOpen) {
            this.toggle();
        }
    }

    getCartItemsForOrder() {
        return this.items.map(item => ({
            variant_id: item.variant_id,
            qty: item.qty
        }));
    }

    async proceedToCheckout() {
        if (this.items.length === 0) {
            window.apiUtils.showNotification('Корзина пуста', 'warning');
            return;
        }

        if (!window.auth.isAuthenticated()) {
            window.apiUtils.showNotification('Войдите в аккаунт для оформления заказа', 'warning');
            showLoginModal();
            return;
        }

        try {
            const checkoutBtn = document.querySelector('.cart-footer .btn-primary');
            if (checkoutBtn) {
                checkoutBtn.disabled = true;
                checkoutBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Оформляем...';
            }

            const orderItems = this.getCartItemsForOrder();
            const idempotencyKey = window.apiUtils.generateIdempotencyKey();

            const order = await window.api.createOrder(orderItems, idempotencyKey);

            await this.clearCart();
            this.close();

            window.apiUtils.showNotification('Заказ создан! Ожидайте подтверждения от менеджера', 'success');

            setTimeout(() => {
                this.showOrderSuccessModal(order);
            }, 1000);

        } catch (error) {
            window.apiUtils.handleApiError(error);
        } finally {
            const checkoutBtn = document.querySelector('.cart-footer .btn-primary');
            if (checkoutBtn) {
                checkoutBtn.disabled = false;
                checkoutBtn.textContent = 'Оформить заказ';
            }
        }
    }



    showOrderSuccessModal(order) {
        const modalHTML = `
            <div id="orderSuccessModal" class="modal show">
                <div class="modal-content">
                    <div class="modal-header">
                        <h2>Заказ успешно создан!</h2>
                        <button class="close-btn" onclick="closeModal('orderSuccessModal')">&times;</button>
                    </div>
                    <div class="order-success-content">
                        <div class="success-icon">
                            <i class="fas fa-check-circle"></i>
                        </div>
                        <div class="order-details">
                            <p><strong>Номер заказа:</strong> #${order.order_id}</p>
                            <p><strong>Статус:</strong> ${getStatusText(order.status)}</p>
                            <p><strong>Сумма товаров:</strong> ${window.apiUtils.formatPrice(order.total_supplier_price_rub)}</p>
                            <p><strong>Услуги:</strong> ${window.apiUtils.formatPrice(order.service_fee_total_rub)}</p>
                            <p><strong>К оплате:</strong> ${window.apiUtils.formatPrice(order.service_fee_total_rub)}</p>
                        </div>
                        <div class="order-actions">
                            ${order.status === 'AWAITING_PAYMENT' ? `
                                <button class="btn btn-primary" onclick="cart.initPayment(${order.order_id})">
                                    <i class="fas fa-credit-card"></i> Оплатить комиссию
                                </button>
                            ` : `
                                <div class="awaiting-confirmation">
                                    <i class="fas fa-clock"></i>
                                    <p>Ваш заказ находится на рассмотрении. Менеджер свяжется с вами в ближайшее время для подтверждения.</p>
                                </div>
                            `}
                            <button class="btn btn-outline" onclick="closeModal('orderSuccessModal')">
                                ${order.status === 'AWAITING_PAYMENT' ? 'Закрыть' : 'Понятно'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        const existingModal = document.getElementById('orderSuccessModal');
        if (existingModal) {
            existingModal.remove();
        }

        document.body.insertAdjacentHTML('beforeend', modalHTML);

        if (!document.getElementById('order-success-styles')) {
            const styles = document.createElement('style');
            styles.id = 'order-success-styles';
            styles.textContent = `
                .order-success-content {
                    text-align: center;
                    padding: 20px 0;
                }

                .success-icon {
                    font-size: 48px;
                    color: #28a745;
                    margin-bottom: 20px;
                }

                .order-details {
                    background: #f8f9fa;
                    padding: 20px;
                    border-radius: 8px;
                    margin: 20px 0;
                    text-align: left;
                }

                .order-details p {
                    margin: 8px 0;
                    display: flex;
                    justify-content: space-between;
                }

                .order-actions {
                    display: flex;
                    gap: 12px;
                    justify-content: center;
                    margin-top: 20px;
                }

                .cart-summary {
                    margin-bottom: 15px;
                    padding: 15px;
                    background: #f8f9fa;
                    border-radius: 8px;
                }

                .cart-summary-row {
                    display: flex;
                    justify-content: space-between;
                    margin: 8px 0;
                }

                .cart-grand-total {
                    border-top: 2px solid #dee2e6;
                    padding-top: 8px;
                    margin-top: 8px;
                }

                .cart-subscription-badge {
                    background: #ffd700;
                    color: #000;
                    padding: 4px 8px;
                    border-radius: 4px;
                    text-align: center;
                    margin-top: 8px;
                    font-size: 12px;
                }

                .cart-products-amount {
                    color: #28a745;
                    font-weight: 600;
                }

                .cart-commission-amount {
                    color: #ff6b6b;
                    font-weight: 600;
                }

                .cart-commission-info {
                    text-align: center;
                    margin: 5px 0;
                    padding: 0 10px;
                }

                .cart-commission-info small {
                    color: #666;
                    font-size: 11px;
                    line-height: 1.3;
                }

                .cart-commission-info i {
                    margin-right: 4px;
                    color: #007bff;
                }

                .awaiting-confirmation {
                    text-align: center;
                    padding: 20px;
                    background: #fff3cd;
                    border-radius: 8px;
                    margin-bottom: 15px;
                }

                .awaiting-confirmation i {
                    font-size: 24px;
                    color: #856404;
                    margin-bottom: 10px;
                    display: block;
                }

                .awaiting-confirmation p {
                    color: #856404;
                    margin: 0;
                    line-height: 1.5;
                }
            `;
            document.head.appendChild(styles);
        }
    }

    async initPayment(orderId) {
        try {
            const payment = await window.api.initPayment(orderId);

            if (payment.pay_url) {
                window.open(payment.pay_url, '_blank');
                window.apiUtils.showNotification('Откроется страница оплаты', 'info');
            } else {
                window.apiUtils.showNotification('Ошибка инициализации платежа', 'error');
            }
        } catch (error) {
            window.apiUtils.handleApiError(error);
        }
    }
}

window.cart = new CartManager();

function toggleCart() {
    window.cart.toggle();
}

function proceedToCheckout() {
    window.cart.proceedToCheckout();
}

document.addEventListener('click', (event) => {
    // Закрытие корзины кликом по overlay или вне корзины
    if (window.cart.isOpen) {
        const cartSidebar = document.getElementById('cartSidebar');
        if (event.target.classList.contains('overlay') ||
            (event.target.id === 'overlay') ||
            (!cartSidebar.contains(event.target) && !event.target.closest('.cart-icon'))) {
            window.cart.close();
        }
    }
});

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && window.cart.isOpen) {
        window.cart.close();
    }
});

window.addEventListener('resize', () => {
    if (window.cart.isOpen && window.innerWidth > 768) {
        window.cart.close();
    }
});

console.log('Cart manager initialized');