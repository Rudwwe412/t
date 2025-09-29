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
        await this.loadProducts();
        this.render();
        this.setupEvents();
        this.animate();
    }

    async loadProducts() {
        try {
            const response = await fetch('/api/v1/catalog/products?limit=12');
            const data = await response.json();
            this.products = data.products || [];
        } catch (error) {
            console.error('Ошибка загрузки товаров:', error);
        }
    }

    render() {
        this.container = document.getElementById('carouselItems');
        this.wrapper = document.querySelector('.carousel-wrapper');

        if (!this.container || this.products.length === 0) return;

        const items = this.products.map(p => `
            <div class="carousel-item" data-handle="${p.handle}" style="cursor: pointer; user-select: none;" onclick="productsCarousel.handleProductClick('${p.handle}')">
                <div class="carousel-item-image">
                    <img src="${p.image_url || 'https://via.placeholder.com/300'}" alt="${p.name}" draggable="false">
                </div>
                <h4>${p.name}</h4>
                <div class="carousel-pricing">
                    <div class="main-price" style="color: #2c3e50 !important;">${this.formatPrice(p.min_price_rub || 0)}</div>
                    <div class="commission-line">+ комиссия ${this.formatPrice(Math.max((p.min_price_rub || 0) * 0.005, 790))}</div>
                </div>
                <button onclick="event.stopPropagation(); cart.addProduct('${p.handle}', 1)" style="position: relative; z-index: 10; width: 100%; text-align: center;">
                    <i class="fas fa-cart-plus"></i> В корзину
                </button>
            </div>
        `).join('');

        this.container.innerHTML = items + items + items;
    }

    handleProductClick(handle) {
        // Используем универсальную функцию для показа товара
        if (window.showProduct) {
            window.showProduct(handle);
        } else {
            // Fallback если универсальная функция не загружена
            if (window.ultraCatalog && window.ultraCatalog.showProductModal) {
                window.ultraCatalog.showProductModal(handle);
            } else if (window.products && window.products.showProductDetails) {
                window.products.showProductDetails(handle);
            } else {
                console.error('No product modal handler available for handle:', handle);
            }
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
            // Не начинаем перетаскивание на кнопках
            if (e.target.closest('button')) {
                return;
            }

            this.isDragging = true;
            this.hasMoved = false;
            this.startX = e.pageX;
            this.scrollLeft = this.offset;
            this.wrapper.style.cursor = 'grabbing';
            e.preventDefault();
        });

        this.wrapper.addEventListener('mousemove', (e) => {
            if (!this.isDragging) return;
            e.preventDefault();
            const x = e.pageX;
            const distance = Math.abs(x - this.startX);

            // Считаем что начали перетаскивать если мышь сдвинулась больше чем на 5px
            if (distance > 5) {
                this.hasMoved = true;
            }

            const walk = (x - this.startX) * 2;
            this.offset = this.scrollLeft + walk;
        });

        this.wrapper.addEventListener('mouseup', () => {
            this.isDragging = false;
            this.wrapper.style.cursor = 'grab';
        });

        this.wrapper.addEventListener('mouseleave', () => {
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


    async createUnifiedProductModal(product) {
        // Полная копия логики из ultra-catalog.html
        const price = product.min_price_rub || 0;
        const isOutOfStock = (product.total_stock || 0) <= 0;

        // Функция для форматирования цены с комиссией
        const formatPriceWithCommission = async (price) => {
            let commission, total;

            try {
                // Получаем актуальную комиссию пользователя
                const commissionResponse = await fetch('/api/v1/user/commission-info');
                if (commissionResponse.ok) {
                    const commissionData = await commissionResponse.json();
                    const percent = commissionData.commission_percent / 100;
                    commission = price * percent;

                    // Применяем ограничения
                    if (!commissionData.has_subscription && commission < commissionData.min_fee) {
                        commission = commissionData.min_fee;
                    }
                    if (commission > commissionData.max_fee) {
                        commission = commissionData.max_fee;
                    }
                } else {
                    // Fallback к статическому расчету
                    commission = Math.max(price * 0.005, 790);
                }
            } catch (error) {
                // Fallback к статическому расчету
                commission = Math.max(price * 0.005, 790);
            }

            total = price + commission;
            return {
                commission: commission,
                total: total,
                html: `
                    <div class="price-display">
                        <div class="main-price">${this.formatPrice(price)}</div>
                        <div class="commission-info">+ комиссия ${this.formatPrice(commission)}</div>
                        <div class="total-price">Итого: ${this.formatPrice(total)}</div>
                    </div>
                `
            };
        };

        const priceData = await formatPriceWithCommission(price);

        const modalHTML = `
            <div id="productModal" class="modal show">
                <div class="modal-content product-modal-content">
                    <div class="modal-header">
                        <h2>${product.name}</h2>
                        <button class="close-btn" onclick="closeProductModal()">&times;</button>
                    </div>
                    <div class="product-modal-body">
                        <div class="product-modal-left">
                            <div class="product-modal-image">
                                <img id="mainProductImage" src="${product.image_urls && product.image_urls.length > 0 ? product.image_urls[0] : product.image_url}" alt="${product.name}">
                            </div>
                            ${product.image_urls && product.image_urls.length > 1 ? `
                                <div class="image-gallery">
                                    ${product.image_urls.map((img, index) => `
                                        <div class="gallery-thumb ${index === 0 ? 'active' : ''}" onclick="switchImage('${img}', this)">
                                            <img src="${img}" alt="Вид ${index + 1}">
                                        </div>
                                    `).join('')}
                                </div>
                            ` : ''}
                            ${product.description ? `<div class="product-description-full">${product.description}</div>` : ''}
                        </div>
                        <div class="product-modal-info">
                            <div class="product-category-large">${product.category_name || ''}</div>
                            <h3 class="product-name-large">${product.base_name || product.name}</h3>

                            <div class="product-price-section">
                                <div id="modalPrice" class="product-price-large">
                                    ${priceData.html}
                                </div>
                                <div id="modalAvailability" class="availability-info">
                                    В наличии: ${typeof product.total_stock === 'number' ? product.total_stock : (product.stock || product.available || 0)} шт.
                                </div>
                            </div>

                            ${product.all_variants && product.all_variants.length > 1 ? `
                                <div class="product-variants">
                                    ${product.memories && product.memories.length > 1 ? `
                                        <div class="variant-group">
                                            <h5>Память:</h5>
                                            <div class="variant-options">
                                                ${product.memories.map(memory => `
                                                    <button class="variant-btn ${product.memory === memory ? 'active' : ''}"
                                                            onclick="selectVariant('memory', '${memory}')">
                                                        ${memory}
                                                    </button>
                                                `).join('')}
                                            </div>
                                        </div>
                                    ` : ''}

                                    ${product.colors && product.colors.length > 1 ? `
                                        <div class="variant-group">
                                            <h5>Цвет:</h5>
                                            <div class="variant-options">
                                                ${product.colors.map(color => `
                                                    <button class="variant-btn ${product.color === color ? 'active' : ''}"
                                                            onclick="selectVariant('color', '${color}')">
                                                        ${color}
                                                    </button>
                                                `).join('')}
                                            </div>
                                        </div>
                                    ` : ''}

                                    ${product.sim_types && product.sim_types.length > 1 ? `
                                        <div class="variant-group">
                                            <h5>SIM:</h5>
                                            <div class="variant-options">
                                                ${product.sim_types.map(simType => `
                                                    <button class="variant-btn ${product.sim_type === simType ? 'active' : ''}"
                                                            onclick="selectVariant('sim_type', '${simType}')">
                                                        ${simType}
                                                    </button>
                                                `).join('')}
                                            </div>
                                        </div>
                                    ` : ''}
                                </div>
                            ` : ''}

                            <div class="product-actions">
                                <button id="modalAddToCart" class="add-to-cart ${isOutOfStock ? 'disabled' : ''}"
                                        ${isOutOfStock ? 'disabled' : ''}
                                        onclick="addToCartFromModal(); closeProductModal()">
                                    ${isOutOfStock ? '<i class="fas fa-exclamation-triangle"></i> Нет в наличии' : '<i class="fas fa-shopping-cart"></i> Добавить в корзину'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // Удаляем существующий модал если есть
        const existingModal = document.getElementById('productModal');
        if (existingModal) {
            existingModal.remove();
        }

        // Добавляем новый модал
        document.body.insertAdjacentHTML('beforeend', modalHTML);
        window.currentProductData = product;
    }

    async createProductModal(product) {
        // Fallback метод для совместимости
        await this.createUnifiedProductModal(product);
    }

    formatPrice(price) {
        return new Intl.NumberFormat('ru-RU', {
            style: 'currency',
            currency: 'RUB',
            minimumFractionDigits: 0,
            maximumFractionDigits: 0
        }).format(price);
    }

    formatPriceWithCrossedOut(price, marketPrice = null) {
        const priceFormatted = this.formatPrice(price);

        // Если есть рыночная цена из БД и она больше нашей, используем её
        if (marketPrice && marketPrice > price) {
            const marketPriceFormatted = this.formatPrice(marketPrice);
            return `
                <div class="price-with-crossed">
                    <div class="crossed-out-price">${marketPriceFormatted}</div>
                    <div class="main-price">${priceFormatted}</div>
                </div>
            `;
        }

        // Если нет рыночной цены, показываем только нашу цену
        return `<span class="main-price">${priceFormatted}</span>`;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    window.productsCarousel = new ProductsCarousel();
});

// Глобальная функция для закрытия модального окна
function closeProductModal() {
    const modal = document.getElementById('productModal');
    if (modal) {
        modal.remove();
    }
    window.currentProductData = null;
}