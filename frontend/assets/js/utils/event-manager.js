// Universal Event Manager для обработки кликов через делегирование
class EventManager {
    constructor() {
        this.initialized = false;
        this.handlers = new Map();
    }

    // Инициализация глобального делегирования событий
    init() {
        if (this.initialized) return;

        // Делегирование кликов на document
        document.addEventListener('click', this.handleClick.bind(this));

        // Делегирование изменения элементов (для select, input и т.д.)
        document.addEventListener('change', this.handleChange.bind(this));

        // Регистрируем стандартные обработчики
        this.registerDefaultHandlers();

        this.initialized = true;
        console.log('EventManager initialized');
    }

    // Главный обработчик кликов
    handleClick(event) {
        const target = event.target;

        // Обработка кнопок добавления в корзину
        if (target.matches('.add-to-cart:not([disabled])')) {
            this.handleAddToCart(event, target);
            return;
        }

        // Обработка кнопок избранного
        if (target.matches('.wishlist-btn')) {
            this.handleWishlist(event, target);
            return;
        }

        // Обработка кликов по товарам
        if (target.matches('[data-product-handle]') || target.closest('[data-product-handle]')) {
            this.handleProductClick(event, target);
            return;
        }

        // Обработка кнопок быстрого просмотра
        if (target.matches('.quick-view-btn')) {
            this.handleQuickView(event, target);
            return;
        }

        // Вызов пользовательских обработчиков
        for (const [selector, handler] of this.handlers) {
            if (target.matches(selector)) {
                handler(event, target);
                break;
            }
        }
    }

    // Обработчик изменений
    handleChange(event) {
        const target = event.target;

        // Обработка фильтров каталога
        if (target.matches('[data-filter]')) {
            this.handleFilterChange(event, target);
            return;
        }

        // Обработка сортировки
        if (target.matches('[data-sort]')) {
            this.handleSortChange(event, target);
            return;
        }
    }

    // Обработка добавления в корзину
    handleAddToCart(event, target) {
        event.stopPropagation();

        const variantId = target.dataset.variantId;
        const productHandle = target.dataset.productHandle;

        if (!variantId || !productHandle) {
            console.error('Missing variant ID or product handle for add to cart');
            return;
        }

        try {
            if (window.catalogManager && window.catalogManager.addVariantToCartById) {
                window.catalogManager.addVariantToCartById(variantId, productHandle);
            } else if (window.cart && window.cart.addProduct) {
                window.cart.addProduct(productHandle, 1);
            } else {
                console.error('No cart manager available');
            }
        } catch (error) {
            console.error('Error adding to cart:', error);
            window.apiUtils?.showNotification('Ошибка при добавлении в корзину', 'error');
        }
    }

    // Обработка избранного
    handleWishlist(event, target) {
        event.stopPropagation();

        const variantId = target.dataset.variantId;
        const isActive = target.classList.contains('active');

        if (!variantId) {
            console.error('Missing variant ID for wishlist action');
            return;
        }

        try {
            if (window.wishlistManager) {
                if (isActive) {
                    window.wishlistManager.removeFromWishlist(variantId);
                } else {
                    window.wishlistManager.addToWishlist(variantId);
                }
            } else {
                console.error('Wishlist manager not available');
            }
        } catch (error) {
            console.error('Error handling wishlist:', error);
            window.apiUtils?.showNotification('Ошибка при работе с избранным', 'error');
        }
    }

    // Обработка клика по товару
    handleProductClick(event, target) {
        // Пропускаем клики по кнопкам
        if (event.target.matches('button') || event.target.closest('button')) {
            return;
        }

        const productElement = target.closest('[data-product-handle]');
        if (!productElement) return;

        const handle = productElement.dataset.productHandle;
        if (!handle) return;

        try {
            if (window.showProduct) {
                window.showProduct(handle);
            } else if (window.ultraCatalog && window.ultraCatalog.showProductModal) {
                window.ultraCatalog.showProductModal(handle);
            } else if (window.products && window.products.showProductDetails) {
                window.products.showProductDetails(handle);
            } else {
                console.error('No product modal handler available');
            }
        } catch (error) {
            console.error('Error showing product:', error);
        }
    }

    // Обработка быстрого просмотра
    handleQuickView(event, target) {
        event.stopPropagation();
        const handle = target.dataset.productHandle;

        if (!handle) {
            console.error('Missing product handle for quick view');
            return;
        }

        this.handleProductClick(event, target);
    }

    // Обработка изменения фильтров
    handleFilterChange(event, target) {
        const filterType = target.dataset.filter;
        const value = target.value;

        if (window.catalogManager && window.catalogManager.updateFilter) {
            window.catalogManager.updateFilter(filterType, value);
        }
    }

    // Обработка изменения сортировки
    handleSortChange(event, target) {
        const sortValue = target.value;

        if (window.catalogManager && window.catalogManager.updateSort) {
            window.catalogManager.updateSort(sortValue);
        }
    }

    // Регистрация стандартных обработчиков
    registerDefaultHandlers() {
        // Закрытие модальных окон
        this.registerHandler('.modal-close, .close-btn', (event, target) => {
            event.preventDefault();
            const modal = target.closest('.modal');
            if (modal) {
                modal.remove();
            }
        });

        // Переключение корзины
        this.registerHandler('.cart-icon', (event, target) => {
            event.preventDefault();
            if (window.toggleCart) {
                window.toggleCart();
            }
        });

        // Модальные окна входа/регистрации
        this.registerHandler('[data-modal]', (event, target) => {
            event.preventDefault();
            const modalType = target.dataset.modal;
            const functionName = `show${modalType.charAt(0).toUpperCase() + modalType.slice(1)}Modal`;

            if (window[functionName]) {
                window[functionName]();
            }
        });
    }

    // Регистрация пользовательского обработчика
    registerHandler(selector, handler) {
        this.handlers.set(selector, handler);
    }

    // Удаление обработчика
    unregisterHandler(selector) {
        this.handlers.delete(selector);
    }

    // Очистка всех обработчиков
    clearHandlers() {
        this.handlers.clear();
    }
}

// Создаем глобальный экземпляр
const eventManager = new EventManager();

// Автоматическая инициализация при загрузке DOM
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        eventManager.init();
    });
} else {
    eventManager.init();
}

// Export for use in modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = eventManager;
}

// Make globally available
window.eventManager = eventManager;