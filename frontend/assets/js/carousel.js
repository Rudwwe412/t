class ProductsCarousel {
    constructor() {
        this.container = null;
        this.wrapper = null;
        this.products = [];
        this.offset = 0;
        this.autoScrollSpeed = 1;
        this.isHovered = false;
        this.isDragging = false;
        this.startX = 0;
        this.scrollLeft = 0;
        this.hasMoved = false;

        this.init();
    }

    async init() {
        console.log('🎠 Carousel initializing...');

        // Show loading state
        this.showLoading();

        await this.loadProducts();

        if (this.products.length === 0) {
            this.showError('Популярные товары не найдены');
            return;
        }

        this.render();
        this.setupEvents();
        this.animate();

        console.log('🎠 Carousel initialized with', this.products.length, 'products');
    }

    showLoading() {
        window.UIUtils.showLoading('carouselItems', 'Загрузка товаров...');
    }

    showError(message) {
        window.UIUtils.showError('carouselItems', message, 'window.productsCarousel.init()');
    }

    async loadProducts() {
        try {
            // Use unified API manager with caching if available, otherwise fallback
            if (window.apiManager && window.apiManager.loadProducts) {
                console.log('Using APIManager for carousel');
                const data = await window.apiManager.loadProducts({ limit: 12 });
                this.products = data.products || [];
            } else {
                console.log('APIManager not available, using direct API call');
                // Fallback to direct API call
                const response = await fetch('/api/v1/catalog/products?limit=12');
                const data = await response.json();
                this.products = data.products || [];
            }

            console.log('Carousel loaded products:', this.products.length);
        } catch (error) {
            console.error('Ошибка загрузки товаров:', error);
            // Try one more fallback
            try {
                console.log('Trying fallback API call');
                const response = await fetch('/api/v1/catalog/products?limit=12');
                const data = await response.json();
                this.products = data.products || [];
                console.log('Fallback loaded products:', this.products.length);
            } catch (fallbackError) {
                console.error('Fallback also failed:', fallbackError);
                this.products = [];
            }
        }
    }

    render() {
        this.container = document.getElementById('carouselItems');
        this.wrapper = document.querySelector('.carousel-wrapper');

        if (!this.container || this.products.length === 0) return;

        // Use unified ProductCard component if available, otherwise fallback
        let items;
        if (window.ProductCard && window.ProductVM) {
            console.log('Using ProductCard for carousel rendering');
            items = this.products.map(product =>
                ProductCard.createCard(product, {
                    layout: 'carousel',
                    showCommission: true,
                    showAddToCart: true
                })
            ).join('');
        } else {
            console.log('ProductCard not available, using fallback rendering');
            // Fallback to original rendering
            items = this.products.map(p => `
                <div class="carousel-item" data-product-handle="${p.handle}" style="cursor: pointer; user-select: none;">
                    <div class="carousel-item-image">
                        <img src="${p.image_url || 'https://via.placeholder.com/300'}" alt="${p.name}" draggable="false">
                    </div>
                    <h4>${p.name}</h4>
                    <div class="carousel-pricing">
                        <div class="main-price" style="color: #2c3e50 !important;">${this.formatPriceFallback(p.min_price_rub || 0)}</div>
                        <div class="commission-line">+ комиссия ${this.formatPriceFallback(Math.max((p.min_price_rub || 0) * 0.005, 790))}</div>
                    </div>
                    <button onclick="event.stopPropagation(); cart.addProduct('${p.handle}', 1)" style="position: relative; z-index: 10; width: 100%; text-align: center;">
                        <i class="fas fa-cart-plus"></i> В корзину
                    </button>
                </div>
            `).join('');
        }

        // Triple the items for infinite scroll effect
        this.container.innerHTML = items + items + items;
    }

    handleProductClick(handle) {
        // DEPRECATED: This method is now handled by EventManager
        // through global event delegation. No need for manual handling.
        console.warn('handleProductClick is deprecated. Using EventManager.');

        // Fallback for compatibility
        if (window.showProduct) {
            window.showProduct(handle);
        }
    }

    setupEvents() {
        this.wrapper.addEventListener('mouseenter', () => {
            this.isHovered = true;
        });

        this.wrapper.addEventListener('mouseleave', () => {
            this.isHovered = false;
            this.isDragging = false;
        });

        // Отдельный обработчик для кликов по товарам
        this.wrapper.addEventListener('click', (e) => {
            // Если не было значительного движения и клик по товару (но не по кнопке)
            if (!this.hasMoved && e.target.closest('.carousel-item') && !e.target.closest('button')) {
                const item = e.target.closest('.carousel-item');
                const handle = item.getAttribute('data-handle');
                if (handle) {
                    this.handleProductClick(handle);
                }
            }
        });

        this.wrapper.addEventListener('mousedown', (e) => {
            this.isDragging = true;
            this.startX = e.pageX - this.container.offsetLeft;
            this.scrollLeft = this.offset;
            this.hasMoved = false;
            this.wrapper.style.cursor = 'grabbing';
            e.preventDefault();
        });

        this.wrapper.addEventListener('mousemove', (e) => {
            if (!this.isDragging) return;
            e.preventDefault();
            const x = e.pageX - this.container.offsetLeft;
            const walk = (x - this.startX) * 2;
            this.offset = this.scrollLeft + walk;

            if (Math.abs(walk) > 5) {
                this.hasMoved = true;
            }
        });

        this.wrapper.addEventListener('mouseup', () => {
            this.isDragging = false;
            this.wrapper.style.cursor = 'grab';
        });

        // Touch events для мобильных устройств
        this.wrapper.addEventListener('touchstart', (e) => {
            this.isDragging = true;
            this.startX = e.touches[0].pageX - this.container.offsetLeft;
            this.scrollLeft = this.offset;
            this.hasMoved = false;
        });

        this.wrapper.addEventListener('touchmove', (e) => {
            if (!this.isDragging) return;
            const x = e.touches[0].pageX - this.container.offsetLeft;
            const walk = (x - this.startX) * 2;
            this.offset = this.scrollLeft + walk;

            if (Math.abs(walk) > 5) {
                this.hasMoved = true;
            }
        });

        this.wrapper.addEventListener('touchend', () => {
            this.isDragging = false;
            this.wrapper.style.cursor = 'grab';
        });
    }

    animate() {
        if (!this.isHovered && !this.isDragging) {
            this.offset -= this.autoScrollSpeed;
        }

        const itemWidth = 320;
        const gap = 24;
        const totalWidth = (itemWidth + gap) * this.products.length;

        if (Math.abs(this.offset) >= totalWidth) {
            this.offset = 0;
        } else if (this.offset > 0) {
            this.offset = -totalWidth + (this.offset % totalWidth);
        }

        this.container.style.transform = `translateX(${this.offset}px)`;
        requestAnimationFrame(() => this.animate());
    }

    // Fallback price formatting if ProductVM not available
    formatPriceFallback(price) {
        return new Intl.NumberFormat('ru-RU', {
            style: 'currency',
            currency: 'RUB',
            minimumFractionDigits: 0,
            maximumFractionDigits: 0
        }).format(price);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    window.productsCarousel = new ProductsCarousel();
});