// Product View Model - единое место для маппинга данных товара
class ProductVM {
    constructor(rawData) {
        this.raw = rawData;
        this._processData();
    }

    _processData() {
        // Унифицированные поля из разных источников
        this.id = this.raw.id || this.raw.variant_id;
        this.variant_id = this.raw.variant_id || this.raw.id;
        this.handle = this.raw.handle || this.raw.product_handle;
        this.product_handle = this.raw.product_handle || this.raw.handle;

        // Название товара
        this.name = this.raw.name || this.raw.title || this.raw.base_name || '';
        this.base_name = this.raw.base_name || this.raw.name || '';

        // Описание
        this.description = this.raw.description || 'Описание товара';

        // Изображения
        this.image_url = this._getImageUrl();
        this.image_urls = this._getImageUrls();

        // Цены
        this.price = this._getPrice();
        this.min_price_rub = this.price;
        this.market_price = this.raw.market_price || null;
        this.commission = this._calculateCommission();
        this.total_price = this.price + this.commission;

        // Наличие
        this.stock = this._getStock();
        this.total_stock = this.stock;
        this.is_out_of_stock = this.stock <= 0;

        // Категории
        this.category_name = this.raw.category_name || this.raw.category || '';
        this.subcategory = this.raw.subcategory || '';

        // Варианты (цвет, память, sim и т.д.)
        this.variants = this._getVariants();
        this.memories = this.raw.memories || [];
        this.colors = this.raw.colors || [];
        this.sim_types = this.raw.sim_types || [];
        this.memory = this.raw.memory || '';
        this.color = this.raw.color || '';
        this.sim_type = this.raw.sim_type || '';
    }

    _getImageUrl() {
        // Приоритет: image_url > image_urls[0] > placeholder
        if (this.raw.image_url) return this.raw.image_url;
        if (this.raw.image_urls && this.raw.image_urls.length > 0) return this.raw.image_urls[0];
        return 'https://via.placeholder.com/300';
    }

    _getImageUrls() {
        if (this.raw.image_urls && Array.isArray(this.raw.image_urls)) {
            return this.raw.image_urls;
        }
        if (this.raw.image_url) {
            return [this.raw.image_url];
        }
        return ['https://via.placeholder.com/300'];
    }

    _getPrice() {
        return this.raw.min_price_rub ||
               this.raw.price ||
               this.raw.price_rub ||
               0;
    }

    _getStock() {
        return this.raw.total_stock ||
               this.raw.stock ||
               this.raw.available ||
               0;
    }

    _calculateCommission() {
        const price = this.price;
        // Статическая логика для примера, можно вынести в настройки
        return Math.max(price * 0.005, 790);
    }

    _getVariants() {
        return this.raw.all_variants ||
               this.raw.variants ||
               [];
    }

    // Вспомогательные методы для UI
    formatPrice(price = this.price) {
        return new Intl.NumberFormat('ru-RU', {
            style: 'currency',
            currency: 'RUB',
            minimumFractionDigits: 0,
            maximumFractionDigits: 0
        }).format(price);
    }

    getFormattedPrice() {
        return this.formatPrice(this.price);
    }

    getFormattedCommission() {
        return this.formatPrice(this.commission);
    }

    getFormattedTotalPrice() {
        return this.formatPrice(this.total_price);
    }

    getPriceDisplayHtml() {
        return `
            <div class="price-display">
                <div class="main-price">${this.getFormattedPrice()}</div>
                <div class="commission-info">+ комиссия ${this.getFormattedCommission()}</div>
                <div class="total-price">Итого: ${this.getFormattedTotalPrice()}</div>
            </div>
        `;
    }

    getAvailabilityText() {
        return `В наличии: ${this.stock} шт.`;
    }

    hasVariants() {
        return this.variants.length > 1 ||
               this.memories.length > 1 ||
               this.colors.length > 1 ||
               this.sim_types.length > 1;
    }

    // Для data-атрибутов
    getDataAttributes() {
        return {
            'data-variant-id': this.variant_id,
            'data-product-handle': this.product_handle,
            'data-price': this.price,
            'data-stock': this.stock
        };
    }
}

// Export for use in modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ProductVM;
}

// Make globally available
window.ProductVM = ProductVM;