class OrdersManager {
    constructor() {
        this.orders = [];
        this.currentOrder = null;
        this.init();
    }

    init() {
        this.checkAuthentication();
        this.loadOrders();
        this.setupEventListeners();
    }

    checkAuthentication() {
        if (!window.auth.isAuthenticated()) {
            window.location.href = '/';
            return;
        }
    }

    setupEventListeners() {
        // Listen for auth changes
        window.addEventListener('auth:logout', () => {
            window.location.href = '/';
        });
    }

    async loadOrders() {
        const spinner = document.getElementById('ordersLoadingSpinner');
        const ordersList = document.getElementById('ordersList');
        const emptyOrders = document.getElementById('emptyOrders');

        try {
            if (spinner) spinner.style.display = 'flex';
            if (ordersList) ordersList.innerHTML = '';
            if (emptyOrders) emptyOrders.style.display = 'none';

            const orders = await window.api.getMyOrders();
            this.orders = orders;

            if (spinner) spinner.style.display = 'none';

            if (orders.length === 0) {
                if (emptyOrders) emptyOrders.style.display = 'block';
                return;
            }

            this.renderOrders(orders);

        } catch (error) {
            if (spinner) spinner.style.display = 'none';
            window.apiUtils.handleApiError(error);
            if (emptyOrders) emptyOrders.style.display = 'block';
        }
    }

    renderOrders(orders) {
        const ordersList = document.getElementById('ordersList');

        const ordersHTML = orders.map(order => {
            const statusClass = this.getStatusClass(order.status);
            const statusText = getStatusText(order.status);

            return `
                <div class="order-card" data-order-id="${order.id}">
                    <div class="order-header">
                        <div class="order-info">
                            <div class="order-number">Заказ #${order.id}</div>
                            <div class="order-date">${window.apiUtils.formatDate(order.created_at)}</div>
                        </div>
                        <div class="order-status">
                            <span class="status-badge ${statusClass}">${statusText}</span>
                        </div>
                    </div>

                    <div class="order-summary">
                        <div class="order-products-preview">
                            ${this.getOrderProductsPreview(order.items)}
                        </div>
                        <div class="order-amounts">
                            <div class="amount-row">
                                <span>Товары:</span>
                                <span class="products-amount">${window.apiUtils.formatPrice(order.total_supplier_price_rub)}</span>
                            </div>
                            <div class="amount-row">
                                <span>Услуги:</span>
                                <span class="commission-amount">${window.apiUtils.formatPrice(order.service_fee_total_rub)}</span>
                            </div>
                        </div>
                    </div>

                    ${order.status === 'AWAITING_PAYMENT' && order.expires_at ? `
                        <div class="payment-timer">
                            <div class="timer-info">
                                <i class="fas fa-clock"></i>
                                <span>До автоотмены: <span id="timer-${order.id}" class="countdown-timer" data-expires="${order.expires_at}">Загрузка...</span></span>
                            </div>
                        </div>
                    ` : ''}

                    <div class="order-actions">
                        <button class="btn btn-outline btn-sm" onclick="ordersManager.viewOrderDetails(${order.id})">
                            <i class="fas fa-eye"></i> Подробнее
                        </button>
                        ${order.status === 'AWAITING_PAYMENT' ? `
                            <button class="btn btn-primary btn-sm" onclick="ordersManager.payOrder(${order.id})">
                                <i class="fas fa-credit-card"></i> Оплатить
                            </button>
                        ` : ''}
                        ${order.status === 'PENDING' || order.status === 'AWAITING_CONFIRMATION' || order.status === 'AWAITING_PAYMENT' ? `
                            <button class="btn btn-danger btn-sm" onclick="ordersManager.cancelOrder(${order.id})">
                                <i class="fas fa-times"></i> Отменить
                            </button>
                        ` : ''}
                    </div>
                </div>
            `;
        }).join('');

        ordersList.innerHTML = ordersHTML;

        // Запускаем таймеры обратного отсчета
        this.startCountdownTimers();
    }

    getStatusClass(status) {
        const statusClasses = {
            'PENDING': 'status-pending',
            'AWAITING_CONFIRMATION': 'status-pending',
            'AWAITING_PAYMENT': 'status-waiting',
            'PAID': 'status-success',
            'CANCELLED': 'status-cancelled',
            'AUTO_CANCELLED': 'status-cancelled',
            'FULFILLED': 'status-fulfilled'
        };
        return statusClasses[status] || 'status-default';
    }

    getOrderProductsPreview(items) {
        if (!items || items.length === 0) {
            return '<div class="products-preview-empty">Нет товаров</div>';
        }

        // Показываем до 3 товаров, остальные скрываем с отметкой "и ещё X"
        const maxDisplay = 3;
        const displayItems = items.slice(0, maxDisplay);
        const remainingCount = items.length - maxDisplay;

        let html = '<div class="products-preview">';

        displayItems.forEach(item => {
            // Сокращаем название до 40 символов
            const shortName = item.product_name && item.product_name.length > 40
                ? item.product_name.substring(0, 40) + '...'
                : (item.product_name || 'Товар');

            html += `
                <div class="product-preview-item">
                    <span class="product-name">${shortName}</span>
                    <span class="product-qty">×${item.qty}</span>
                </div>
            `;
        });

        if (remainingCount > 0) {
            html += `<div class="product-preview-more">и ещё ${remainingCount} тов.</div>`;
        }

        html += '</div>';
        return html;
    }

    getOrderItemsDetails(items) {
        if (!items || items.length === 0) {
            return '<div class="no-items">Нет товаров в заказе</div>';
        }

        let html = '';
        items.forEach(item => {
            const totalPrice = item.total_price_rub || (item.unit_price_rub * item.qty);
            const commission = item.commission_rub || 0;
            const commissionPercent = item.commission_percent || 0;
            const commissionStep = item.commission_step || 0;

            html += `
                <div class="order-item">
                    <div class="order-item-main">
                        <div class="order-item-info">
                            <div class="product-name-full">${item.product_name || 'Неизвестный товар'}</div>
                            <div class="product-details">
                                <span class="product-brand">${item.product_brand || 'Unknown'}</span>
                                ${item.product_sku ? `<span class="product-sku">SKU: ${item.product_sku}</span>` : ''}
                                ${item.supplier_name ? `<span class="supplier-name">Продавец: ${item.supplier_name}</span>` : ''}
                            </div>
                        </div>
                        <div class="order-item-pricing">
                            <div class="quantity">Количество: <strong>×${item.qty}</strong></div>
                            <div class="unit-price">Цена за единицу: <strong>${window.apiUtils.formatPrice(item.unit_price_rub)}</strong></div>
                            <div class="total-price">Сумма: <strong>${window.apiUtils.formatPrice(totalPrice)}</strong></div>
                            <div class="commission">Услуги (${commissionPercent.toFixed(1)}%): <strong>${window.apiUtils.formatPrice(commission)}</strong></div>
                        </div>
                    </div>
                </div>
            `;
        });

        return html;
    }

    getContactCardsForOrder(order) {
        if (!order.items || order.items.length === 0) {
            return '<div class="no-contacts">Нет контактов продавцов</div>';
        }

        // Группируем товары по поставщикам
        const supplierGroups = {};
        order.items.forEach(item => {
            const supplierId = item.supplier_id;
            if (!supplierGroups[supplierId]) {
                supplierGroups[supplierId] = {
                    supplier_name: item.supplier_name || 'Неизвестный продавец',
                    supplier_contact: item.supplier_contact,
                    items: []
                };
            }
            supplierGroups[supplierId].items.push(item);
        });

        let html = '';
        Object.values(supplierGroups).forEach((group, index) => {
            const productNames = group.items.map(item => item.product_name).join(', ');

            html += `
                <div class="contact-card">
                    <div class="contact-header">
                        <i class="fas fa-store"></i>
                        <span>${group.supplier_name}</span>
                    </div>
                    <div class="contact-details">
                        ${group.supplier_contact ? `
                            <p><i class="fas fa-phone"></i> ${group.supplier_contact}</p>
                        ` : `
                            <p><i class="fas fa-exclamation-triangle"></i> Контакт будет предоставлен после подтверждения оплаты</p>
                        `}
                    </div>
                    <div class="contact-products">
                        <p><strong>Товары:</strong> ${productNames}</p>
                    </div>
                </div>
            `;
        });

        return html;
    }

    async viewOrderDetails(orderId) {
        try {
            // Найдем заказ в локальном списке
            const order = this.orders.find(o => o.id === orderId);
            if (!order) {
                window.apiUtils.showNotification('Заказ не найден', 'error');
                return;
            }

            this.currentOrder = order;
            this.showOrderDetailsModal(order);

        } catch (error) {
            window.apiUtils.handleApiError(error);
        }
    }

    showOrderDetailsModal(order) {
        const modal = document.getElementById('orderDetailsModal');
        const title = document.getElementById('orderDetailsTitle');
        const content = document.getElementById('orderDetailsContent');

        title.textContent = `Заказ #${order.id}`;

        const statusClass = this.getStatusClass(order.status);
        const statusText = getStatusText(order.status);

        const detailsHTML = `
            <div class="order-details-content">
                <div class="order-details-header">
                    <div class="detail-row">
                        <span class="detail-label">Статус:</span>
                        <span class="status-badge ${statusClass}">${statusText}</span>
                    </div>
                    <div class="detail-row">
                        <span class="detail-label">Дата создания:</span>
                        <span>${window.apiUtils.formatDate(order.created_at)}</span>
                    </div>
                    <div class="detail-row">
                        <span class="detail-label">Сумма товаров:</span>
                        <span class="products-amount">${window.apiUtils.formatPrice(order.total_supplier_price_rub)}</span>
                    </div>
                    <div class="detail-row">
                        <span class="detail-label">Услуги сервиса:</span>
                        <span class="commission-amount">${window.apiUtils.formatPrice(order.service_fee_total_rub)}</span>
                    </div>
                </div>

                <div class="order-items-section">
                    <h4>Товары в заказе:</h4>
                    <div class="order-items-list">
                        ${this.getOrderItemsDetails(order.items)}
                    </div>
                </div>

                ${order.status === 'PENDING' || order.status === 'AWAITING_CONFIRMATION' ? `
                    <div class="order-status-info awaiting-confirmation">
                        <i class="fas fa-clock"></i>
                        <div>
                            <h4>Ожидает подтверждения</h4>
                            <p>Ваш заказ находится на рассмотрении. Менеджер свяжется с вами в ближайшее время для подтверждения деталей заказа.</p>
                        </div>
                    </div>
                ` : ''}

                ${order.status === 'AWAITING_PAYMENT' ? `
                    <div class="order-status-info awaiting-payment">
                        <i class="fas fa-credit-card"></i>
                        <div>
                            <h4>Готов к оплате</h4>
                            <p>Заказ подтвержден менеджером. Оплатите комиссию сервиса, чтобы получить контактные данные продавцов.</p>
                        </div>
                    </div>
                    <div class="order-payment-section">
                        <button class="btn btn-primary btn-large" onclick="ordersManager.payOrder(${order.id})">
                            <i class="fas fa-credit-card"></i> Оплатить ${window.apiUtils.formatPrice(order.service_fee_total_rub)}
                        </button>
                    </div>
                ` : ''}

                ${order.status === 'PAID' || order.status === 'FULFILLED' ? `
                    <div class="order-status-info paid">
                        <i class="fas fa-check-circle"></i>
                        <div>
                            <h4>Оплачено</h4>
                            <p>Услуги оплачена. Ниже указаны контактные данные продавцов для каждой позиции заказа.</p>
                        </div>
                    </div>
                    <div class="contact-info-section">
                        <h4>Контактные данные продавцов:</h4>
                        <div class="contact-cards">
                            ${this.getContactCardsForOrder(order)}
                        </div>
                    </div>
                ` : ''}

                <div class="order-actions-footer">
                    ${order.status === 'PENDING' || order.status === 'AWAITING_CONFIRMATION' || order.status === 'AWAITING_PAYMENT' ? `
                        <button class="btn btn-danger" onclick="ordersManager.cancelOrder(${order.id})">
                            <i class="fas fa-times"></i> Отменить заказ
                        </button>
                    ` : ''}
                    <button class="btn btn-outline" onclick="closeModal('orderDetailsModal')">
                        Закрыть
                    </button>
                </div>
            </div>
        `;

        content.innerHTML = detailsHTML;
        modal.classList.add('show');
        document.getElementById('overlay').classList.add('show');
    }

    async payOrder(orderId) {
        try {
            const payment = await window.api.initPayment(orderId);

            if (payment.pay_url) {
                window.open(payment.pay_url, '_blank');
                window.apiUtils.showNotification('Откроется страница оплаты', 'info');

                // Закрыть модал если открыт
                closeModal('orderDetailsModal');
            } else {
                window.apiUtils.showNotification('Ошибка инициализации платежа', 'error');
            }
        } catch (error) {
            window.apiUtils.handleApiError(error);
        }
    }

    async cancelOrder(orderId) {
        if (!confirm('Вы уверены, что хотите отменить этот заказ?')) {
            return;
        }

        try {
            await window.api.cancelOrder(orderId);
            window.apiUtils.showNotification('Заказ отменен', 'success');

            // Обновить список заказов
            await this.loadOrders();

            // Закрыть модал если открыт
            closeModal('orderDetailsModal');

        } catch (error) {
            window.apiUtils.handleApiError(error);
        }
    }

    startCountdownTimers() {
        // Очищаем существующие таймеры
        if (this.countdownIntervals) {
            this.countdownIntervals.forEach(interval => clearInterval(interval));
        }
        this.countdownIntervals = [];

        // Находим все элементы с таймерами
        const timers = document.querySelectorAll('.countdown-timer');

        timers.forEach(timer => {
            const expiresAt = timer.getAttribute('data-expires');
            if (!expiresAt) return;

            const updateTimer = () => {
                const now = new Date();
                const expiry = new Date(expiresAt);
                const diff = expiry - now;

                if (diff <= 0) {
                    timer.textContent = 'Истекло';
                    timer.style.color = '#dc3545';
                    // Перезагружаем заказы при истечении времени
                    setTimeout(() => this.loadOrders(), 1000);
                    return;
                }

                const hours = Math.floor(diff / (1000 * 60 * 60));
                const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
                const seconds = Math.floor((diff % (1000 * 60)) / 1000);

                timer.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;

                // Меняем цвет в зависимости от оставшегося времени
                if (diff < 5 * 60 * 1000) { // менее 5 минут
                    timer.style.color = '#dc3545'; // красный
                } else if (diff < 10 * 60 * 1000) { // менее 10 минут
                    timer.style.color = '#ffc107'; // желтый
                } else {
                    timer.style.color = '#28a745'; // зеленый
                }
            };

            // Обновляем сразу
            updateTimer();

            // Создаем интервал для обновления каждую секунду
            const interval = setInterval(updateTimer, 1000);
            this.countdownIntervals.push(interval);
        });
    }
}

// Initialize orders manager when DOM is ready and auth is loaded
document.addEventListener('DOMContentLoaded', () => {
    // Ждем пока auth manager и API клиент полностью инициализируются
    const initOrdersManager = () => {
        if (window.auth && window.api && window.api.token) {
            window.ordersManager = new OrdersManager();
        } else {
            // Повторяем попытку через 200ms если auth еще не готов
            setTimeout(initOrdersManager, 200);
        }
    };

    // Начинаем проверку через 200ms
    setTimeout(initOrdersManager, 200);
});

console.log('Orders manager script loaded');